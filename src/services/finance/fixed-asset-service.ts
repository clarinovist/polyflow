import { prisma } from '@/lib/core/prisma';
import {
    ReferenceType,
    AssetStatus,
    JournalStatus,
    Prisma,
} from '@prisma/client';
import { CreateJournalEntryInput } from '@/services/accounting/types';
import {
    createJournalEntry,
    postJournal,
} from '@/services/accounting/journals-service';
import {
    resolveAccount,
    type AccountRole,
} from '@/services/accounting/account-resolver';
import { resolveAccountCode } from '@/services/accounting/account-mapping-policy';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    suggestPairedAccounts,
    type PairedAccountIds,
} from '@/lib/finance/fixed-asset-form';
import {
    toBusinessDateString,
    normalizeToBusinessDay,
    businessDateToEntryDate,
} from '@/lib/utils/timezone';
import { depreciationForMonth } from '@/lib/finance/depreciation-schedule';

export interface DepreciationRunSummary {
    journalIds: string[];
    skippedCount: number;
}

/** Map AssetCategory → resolver roles for asset account, depreciation, accumulated depreciation */
const ASSET_CATEGORY_ROLES: Record<
    string,
    {
        assetRole: string;
        deprRole: string;
        accumRole: string;
        defaultLifeMonths: number;
    }
> = {
    MACHINERY: {
        assetRole: 'fixed-asset-machinery',
        deprRole: 'depreciation-expense',
        accumRole: 'accumulated-depreciation',
        defaultLifeMonths: 60,
    },
    VEHICLE: {
        assetRole: 'fixed-asset-vehicles',
        deprRole: 'depreciation-expense',
        accumRole: 'accumulated-depreciation',
        defaultLifeMonths: 48,
    },
    BUILDING: {
        assetRole: 'fixed-asset-buildings',
        deprRole: 'depreciation-expense',
        accumRole: 'accumulated-depreciation',
        defaultLifeMonths: 240,
    },
    EQUIPMENT: {
        assetRole: 'fixed-asset-equipment',
        deprRole: 'depreciation-expense',
        accumRole: 'accumulated-depreciation',
        defaultLifeMonths: 60,
    },
    OTHER: {
        assetRole: 'fixed-asset-machinery',
        deprRole: 'depreciation-expense',
        accumRole: 'accumulated-depreciation',
        defaultLifeMonths: 60,
    },
};

/**
 * Akun biaya & akumulasi penyusutan yang cocok dengan nama Akun Aset produk
 * (aturan yang sama dengan form aset manual). Kosong bila Akun Aset tidak ada
 * di daftar atau tidak ada kecocokan tunggal.
 */
async function findPairedAccountIds(
    tx: Prisma.TransactionClient,
    assetAccountId: string,
): Promise<PairedAccountIds> {
    const accounts = await tx.account.findMany({
        select: {
            id: true,
            code: true,
            name: true,
            type: true,
            category: true,
            isActive: true,
            parentId: true,
        },
    });
    const assetAccount = accounts.find((a) => a.id === assetAccountId);
    if (!assetAccount) return {};
    return suggestPairedAccounts(assetAccount, accounts);
}

export class FixedAssetService {
    /**
     * Get all fixed assets
     */
    static async getAssets() {
        return await prisma.fixedAsset.findMany({
            include: {
                assetAccount: { select: { name: true, code: true } },
                accumDepreciationAccount: {
                    select: { name: true, code: true },
                },
                depreciationExpenseAccount: {
                    select: { name: true, code: true },
                },
            },
            orderBy: { purchaseDate: 'desc' },
        });
    }

    /**
     * Create FixedAsset from Goods Receipt (non-stock path).
     * Called inside a transaction from receipts-service.
     */
    static async createFromGoodsReceipt(params: {
        tx: Prisma.TransactionClient;
        productVariantId: string;
        purchaseOrderId?: string | null;
        goodsReceiptId: string;
        purchaseOrderItemId?: string | null;
        receivedQty: number;
        unitCost: number;
        receivedDate: Date;
        locationId: string;
        userId: string;
    }) {
        const tx = params.tx;

        // Reject non-integer qty
        if (!Number.isInteger(params.receivedQty) || params.receivedQty < 1) {
            throw new BusinessRuleError(
                'Qty aset tetap harus bilangan bulat ≥ 1',
            );
        }

        const variant = await tx.productVariant.findUnique({
            where: { id: params.productVariantId },
            include: { product: true },
        });
        if (!variant)
            throw new BusinessRuleError(
                `Product variant not found: ${params.productVariantId}`,
            );

        const product = variant.product;
        const category =
            ((product as Record<string, unknown>).assetCategory as string) ||
            'OTHER';
        const catConfig =
            ASSET_CATEGORY_ROLES[category] || ASSET_CATEGORY_ROLES['OTHER'];

        // Enforce inventoryAccountId for FIXED_ASSET
        if (!product.inventoryAccountId) {
            throw new BusinessRuleError(
                `Produk aset tetap "${product.name}" belum punya Akun Aset Tetap. ` +
                    `Silakan edit produk → pilih Akun Aset Tetap (category FIXED_ASSET) di master.`,
            );
        }

        // Resolve accounts: pasangan dari nama Akun Aset bila cocok, selain itu resolver.
        const assetAccountId = product.inventoryAccountId;
        const paired = await findPairedAccountIds(tx, assetAccountId);
        const deprAccountId =
            paired.depreciationAccountId ??
            (await resolveAccount(catConfig.deprRole as AccountRole)).id;
        const accumAccountId =
            paired.accumulatedDepreciationAccountId ??
            (await resolveAccount(catConfig.accumRole as AccountRole)).id;

        // Resolve GR/IR clearing — align with inventory GR path (accrual model)
        const apAccountCode = await resolveAccountCode(
            product.productType,
            'gr-clearing',
        );
        const apAccountId = (
            await tx.account.findFirst({
                where: { code: apAccountCode.code },
            })
        )?.id;
        if (!apAccountId)
            throw new BusinessRuleError(
                `Akun GR/IR Clearing tidak ditemukan: ${apAccountCode.code}`,
            );

        const qty = params.receivedQty;

        // Generate asset codes — in-memory seq to avoid collision within tx
        // Query existing codes for today from tx (sees uncommitted creates)
        const wibDate = toBusinessDateString(params.receivedDate); // YYYYMMDD in WIB
        const prefix = `AST-${wibDate}-`;
        const lastRow = await tx.fixedAsset.findFirst({
            where: { assetCode: { startsWith: prefix } },
            orderBy: { assetCode: 'desc' },
            select: { assetCode: true },
        });
        let seq = lastRow
            ? parseInt(lastRow.assetCode.replace(prefix, ''), 10) + 1
            : 1;

        // Useful life: variant.attributes.usefulLifeMonths (we store custom here since Product has no attributes) → product.attributes (future) → category default → 60
        const variantAttrs = (
            variant as unknown as {
                attributes?: Record<string, unknown> | null;
            }
        )?.attributes as Record<string, unknown> | null | undefined;
        const productAttrs = (
            product as unknown as {
                attributes?: Record<string, unknown> | null;
            }
        )?.attributes as Record<string, unknown> | null | undefined;
        const fromVariant =
            variantAttrs?.usefulLifeMonths != null
                ? Number(variantAttrs.usefulLifeMonths)
                : null;
        const fromProduct =
            productAttrs?.usefulLifeMonths != null
                ? Number(productAttrs.usefulLifeMonths)
                : null;
        const customLife = fromVariant ?? fromProduct;
        const usefulLifeMonths =
            customLife && customLife > 0
                ? customLife
                : catConfig.defaultLifeMonths;

        const createdAssets: string[] = [];

        for (let i = 1; i <= qty; i++) {
            const assetCode = `${prefix}${seq.toString().padStart(3, '0')}`;
            seq++;
            const assetName = qty > 1 ? `${product.name} #${i}` : product.name;

            const asset = await tx.fixedAsset.create({
                data: {
                    assetCode,
                    name: assetName,
                    category, // label: "MACHINERY", "VEHICLE", etc.
                    purchaseDate: params.receivedDate,
                    purchaseValue: params.unitCost,
                    usefulLifeMonths,
                    assetAccountId,
                    depreciationAccountId: deprAccountId,
                    accumulatedDepreciationAccountId: accumAccountId,
                    status: AssetStatus.ACTIVE,
                    locationId: params.locationId,
                    productVariantId: params.productVariantId,
                    purchaseOrderId: params.purchaseOrderId || null,
                    goodsReceiptId: params.goodsReceiptId,
                    purchaseOrderItemId: params.purchaseOrderItemId || null,
                },
            });
            createdAssets.push(asset.id);
        }

        // Journal: Dr Asset Account / Cr GR/IR Clearing — inside same tx
        const totalAmount = params.unitCost * qty;

        await createJournalEntry(
            {
                entryDate: normalizeToBusinessDay(params.receivedDate),
                description: `GR Pembelian Aset Tetap - ${product.name} (x${qty})`,
                reference: `GR-${params.goodsReceiptId.slice(0, 8)}`,
                referenceType: ReferenceType.GOODS_RECEIPT,
                referenceId: params.goodsReceiptId,
                isAutoGenerated: true,
                status: JournalStatus.POSTED,
                lines: [
                    {
                        accountId: assetAccountId,
                        debit: totalAmount,
                        credit: 0,
                        description: `Aset Tetap: ${product.name}`,
                    },
                    {
                        accountId: apAccountId,
                        debit: 0,
                        credit: totalAmount,
                        description: `GR/IR: ${product.name}`,
                    },
                ],
            } as unknown as CreateJournalEntryInput,
            tx,
        );

        return createdAssets;
    }

    /**
     * Create a new fixed asset
     */
    static async createAsset(data: {
        assetCode: string;
        name: string;
        category: string;
        purchaseDate: Date;
        purchaseValue: number;
        usefulLifeMonths: number;
        assetAccountId: string;
        depreciationAccountId: string;
        accumulatedDepreciationAccountId: string;
    }) {
        return await prisma.fixedAsset.create({
            data: {
                ...data,
                scrapValue: 0,
                status: AssetStatus.ACTIVE,
            },
        });
    }

    /**
     * Run monthly depreciation for all active assets.
     * Returns the ids of the journals that were posted.
     */
    static async runDepreciation(year: number, month: number, userId: string) {
        const summary = await FixedAssetService.runDepreciationWithSummary(
            year,
            month,
            userId,
        );
        return summary.journalIds;
    }

    /**
     * Same run as runDepreciation, but also reports how many candidate assets
     * were skipped because they have nothing to depreciate in the period
     * (useful life ended, not acquired yet, or no depreciable value).
     * Skipped assets get no journal and keep their lastDepreciationDate.
     */
    static async runDepreciationWithSummary(
        year: number,
        month: number,
        userId: string,
    ): Promise<DepreciationRunSummary> {
        // WIB start-of-month instant for the "already depreciated this month" guard.
        const firstDayOfMonth = businessDateToEntryDate(
            `${year}-${String(month).padStart(2, '0')}-01`,
        );
        const now = new Date();

        // Find all active assets that haven't been depreciated this month
        const assetsToDepreciate = await prisma.fixedAsset.findMany({
            where: {
                status: AssetStatus.ACTIVE,
                OR: [
                    { lastDepreciationDate: null },
                    { lastDepreciationDate: { lt: firstDayOfMonth } },
                ],
            },
        });

        if (assetsToDepreciate.length === 0) {
            return { journalIds: [], skippedCount: 0 };
        }

        const journalIds: string[] = [];
        let skippedCount = 0;

        await prisma.$transaction(async (tx) => {
            for (const asset of assetsToDepreciate) {
                const amount = depreciationForMonth(
                    {
                        purchaseDate: asset.purchaseDate,
                        purchaseValue: Number(asset.purchaseValue),
                        scrapValue: Number(asset.scrapValue),
                        usefulLifeMonths: asset.usefulLifeMonths,
                    },
                    year,
                    month,
                );

                if (amount <= 0) {
                    skippedCount++;
                    continue;
                }

                const journalData = {
                    entryDate: normalizeToBusinessDay(new Date()),
                    description: `Monthly Depreciation for Asset: ${asset.assetCode} - ${asset.name}`,
                    reference: asset.assetCode,
                    referenceType: ReferenceType.MANUAL_ENTRY,
                    referenceId: asset.id,
                    lines: [
                        {
                            accountId: asset.depreciationAccountId,
                            debit: amount,
                            credit: 0,
                        },
                        {
                            accountId: asset.accumulatedDepreciationAccountId,
                            debit: 0,
                            credit: amount,
                        },
                    ],
                    userId,
                    createdById: userId,
                } as unknown as CreateJournalEntryInput;

                const journal = await createJournalEntry(journalData, tx);
                await postJournal(journal.id, userId, tx);

                await tx.fixedAsset.update({
                    where: { id: asset.id },
                    data: { lastDepreciationDate: now },
                });

                journalIds.push(journal.id);
            }
        });

        return { journalIds, skippedCount };
    }
}
