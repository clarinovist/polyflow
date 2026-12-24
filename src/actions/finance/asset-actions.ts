'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma as db } from '@/lib/core/prisma';
import {
    AssetFormValues,
    CreateAssetValues,
    createAssetSchema,
    DepreciationCatchUpValues,
    depreciationCatchUpSchema,
} from '@/lib/schemas/finance';
import { expandAssetCodes } from '@/lib/finance/fixed-asset-form';
import { revalidatePath } from 'next/cache';
import { logger } from '@/lib/config/logger';
import { JournalStatus, Prisma } from '@prisma/client';
import {
    safeAction,
    ApplicationError,
    BusinessRuleError,
    ValidationError,
} from '@/lib/errors/errors';
import {
    requireFinanceAccess,
    requireFinanceMutation,
} from '@/lib/auth/finance-access';
import { FixedAssetService } from '@/services/finance/fixed-asset-service';
import {
    catchUpDepreciation,
    getMissedDepreciation,
} from '@/services/finance/depreciation-catch-up-service';
import { toBusinessDateString } from '@/lib/utils/timezone';

const ASSET_HAS_JOURNAL_MESSAGE =
    'Aset tidak bisa dihapus karena sudah punya jurnal (penyusutan/penerimaan barang). ' +
    'Void jurnal penyusutannya dulu di menu Jurnal, atau ubah status aset menjadi Dilepas.';
const ASSET_FROM_RECEIPT_MESSAGE =
    'Aset dari Penerimaan Barang tidak bisa dihapus di sini; ' +
    'batalkan lewat Penerimaan Barang/retur, atau ubah status menjadi Dilepas.';

/**
 * An asset that already has accounting history must not be deleted: the
 * journals would be left pointing at a card that no longer exists.
 * VOIDED journals no longer count, so a voided asset can be removed.
 */
async function assertAssetDeletable(id: string): Promise<void> {
    const asset = await db.fixedAsset.findUnique({
        where: { id },
        select: { goodsReceiptId: true },
    });
    // Unknown id: let the delete report it as not found.
    if (!asset) return;
    if (asset.goodsReceiptId) {
        throw new BusinessRuleError(ASSET_FROM_RECEIPT_MESSAGE);
    }
    const postedJournal = await db.journalEntry.findFirst({
        where: { referenceId: id, status: JournalStatus.POSTED },
        select: { id: true },
    });
    if (postedJournal) {
        throw new BusinessRuleError(ASSET_HAS_JOURNAL_MESSAGE);
    }
}

/**
 * Keep errors the user can act on (validation, permission, duplicate asset
 * code, missing record) so safeAction can report them; hide anything else
 * behind a generic message.
 */
function toAssetActionError(error: unknown, fallbackMessage: string): unknown {
    if (error instanceof ApplicationError) return error;
    if (error instanceof Prisma.PrismaClientKnownRequestError) return error;
    return new BusinessRuleError(fallbackMessage);
}

export const getAssets = withTenant(async function getAssets() {
    return safeAction(async () => {
        await requireFinanceAccess();
        try {
            const assets = await db.fixedAsset.findMany({
                include: {
                    assetAccount: true,
                    accumDepreciationAccount: true,
                    depreciationExpenseAccount: true,
                    location: { select: { name: true } },
                },
                orderBy: { createdAt: 'desc' },
            });

            // Resolve source PO/GR numbers in a single batched lookup each.
            // FixedAsset stores purchaseOrderId/goodsReceiptId as scalars (no relation),
            // so we map ids -> human-readable numbers here for display/traceability.
            const poIds = [
                ...new Set(
                    assets
                        .map((a) => a.purchaseOrderId)
                        .filter(Boolean) as string[],
                ),
            ];
            const grIds = [
                ...new Set(
                    assets
                        .map((a) => a.goodsReceiptId)
                        .filter(Boolean) as string[],
                ),
            ];

            const [pos, grs] = await Promise.all([
                poIds.length
                    ? db.purchaseOrder.findMany({
                          where: { id: { in: poIds } },
                          select: { id: true, orderNumber: true },
                      })
                    : Promise.resolve([]),
                grIds.length
                    ? db.goodsReceipt.findMany({
                          where: { id: { in: grIds } },
                          select: { id: true, receiptNumber: true },
                      })
                    : Promise.resolve([]),
            ]);

            const poMap = new Map(pos.map((p) => [p.id, p.orderNumber]));
            const grMap = new Map(grs.map((g) => [g.id, g.receiptNumber]));

            return assets.map((a) => ({
                ...a,
                purchaseValue: Number(a.purchaseValue),
                scrapValue: Number(a.scrapValue),
                purchaseOrderNumber: a.purchaseOrderId
                    ? (poMap.get(a.purchaseOrderId) ?? null)
                    : null,
                goodsReceiptNumber: a.goodsReceiptId
                    ? (grMap.get(a.goodsReceiptId) ?? null)
                    : null,
                locationName: a.location?.name ?? null,
            }));
        } catch (error) {
            logger.error('Failed to fetch assets', {
                error,
                module: 'AssetActions',
            });
            throw new BusinessRuleError(
                'Failed to fetch assets. Please try again later.',
            );
        }
    });
});

/** Form sends an empty string for "Tanpa lokasi"; the column wants no value. */
function emptyToUndefined(value: string | undefined): string | undefined {
    return value ? value : undefined;
}

export const createAsset = withTenant(async function createAsset(
    data: CreateAssetValues,
) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            const result = createAssetSchema.safeParse(data);
            if (!result.success) {
                throw new ValidationError(result.error.issues[0].message);
            }

            const { quantity, locationId, ...assetData } = result.data;
            // Codes are derived here, never taken from the client.
            const codes = expandAssetCodes(assetData.assetCode, quantity);

            // One transaction: either every unit gets its card or none does.
            await db.$transaction(async (tx) => {
                for (const assetCode of codes) {
                    await tx.fixedAsset.create({
                        data: {
                            ...assetData,
                            assetCode,
                            locationId: emptyToUndefined(locationId),
                            status: 'ACTIVE',
                        },
                    });
                }
            });

            revalidatePath('/finance/assets');
            return { count: codes.length };
        } catch (error) {
            if (error instanceof ValidationError) throw error;

            logger.error('Failed to create asset', {
                error,
                module: 'AssetActions',
            });
            throw toAssetActionError(
                error,
                'Gagal menyimpan aset. Periksa kembali isian.',
            );
        }
    });
});

export const updateAsset = withTenant(async function updateAsset(
    id: string,
    data: Partial<AssetFormValues>,
) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            // '' means "Tanpa lokasi" -> clear the link; undefined leaves it alone.
            const locationPatch =
                data.locationId === undefined
                    ? {}
                    : { locationId: emptyToUndefined(data.locationId) ?? null };
            await db.fixedAsset.update({
                where: { id },
                data: {
                    ...data,
                    ...locationPatch,
                    updatedAt: new Date(),
                },
            });

            revalidatePath('/finance/assets');
        } catch (error) {
            logger.error('Failed to update asset', {
                error,
                assetId: id,
                module: 'AssetActions',
            });
            throw toAssetActionError(
                error,
                'Gagal memperbarui aset. Periksa kembali isian.',
            );
        }
    });
});

export const deleteAsset = withTenant(async function deleteAsset(id: string) {
    return safeAction(async () => {
        await requireFinanceMutation();
        try {
            await assertAssetDeletable(id);
            await db.fixedAsset.delete({
                where: { id },
            });

            revalidatePath('/finance/assets');
        } catch (error) {
            logger.error('Failed to delete asset', {
                error,
                assetId: id,
                module: 'AssetActions',
            });
            throw toAssetActionError(error, 'Gagal menghapus aset.');
        }
    });
});

export const runDepreciation = withTenant(async function runDepreciation() {
    return safeAction(async () => {
        const session = await requireFinanceMutation();
        // Business (WIB) month, not the server's UTC calendar.
        const [year, month] = toBusinessDateString(new Date())
            .split('-')
            .map(Number);
        const { journalIds, skippedCount } =
            await FixedAssetService.runDepreciationWithSummary(
                year,
                month,
                session.user.id,
            );
        revalidatePath('/finance/assets');
        return {
            count: journalIds.length,
            skipped: skippedCount,
            message: `Penyusutan diproses untuk ${journalIds.length} aset; ${skippedCount} aset dilewati (umur manfaat habis/belum diperoleh).`,
        };
    });
});

export const getMissedDepreciationMonths = withTenant(
    async function getMissedDepreciationMonths() {
        return safeAction(async () => {
            await requireFinanceAccess();
            return getMissedDepreciation();
        });
    },
);

export const runDepreciationCatchUp = withTenant(
    async function runDepreciationCatchUp(input: DepreciationCatchUpValues) {
        return safeAction(async () => {
            const session = await requireFinanceMutation();
            const parsed = depreciationCatchUpSchema.safeParse(input);
            if (!parsed.success) {
                throw new ValidationError('Bulan mulai susulan tidak valid.');
            }
            try {
                return await catchUpDepreciation(parsed.data, session.user.id);
            } finally {
                // Juga saat gagal: bulan yang sudah tersimpan harus terlihat.
                revalidatePath('/finance/assets');
            }
        });
    },
);
