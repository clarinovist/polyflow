import { prisma, getTenantDbFromContext } from '@/lib/core/prisma';
import { logActivity } from '@/lib/tools/audit';
import { InventoryCoreService } from '@/services/inventory/core-service';
import { AccountingService } from '@/services/accounting/accounting-service';
import {
    JournalStatus,
    MovementType,
    NotificationType,
    PurchaseOrderStatus,
    Prisma,
    ReferenceType,
} from '@prisma/client';
import { CreateGoodsReceiptValues } from '@/lib/schemas/purchasing';
import { createDraftBillFromPo } from '@/services/purchasing/invoices-service';
import { logger } from '@/lib/config/logger';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    canonicalizeReceiptQuantity,
    resolveReceiptNetTotal,
    resolveReceiptNetUnitCost,
} from '@/lib/purchasing/receipt-valuation';
import { FixedAssetService } from '@/services/finance/fixed-asset-service';
import { resolveAccount } from '@/services/accounting/account-resolver';

async function notifyFinanceOfGoodsReceipt(
    receiptId: string,
    purchaseOrderId: string,
    items: Array<{
        receivedQty: number;
        unitCost?: Prisma.Decimal | number | null;
    }>,
) {
    const [{ NotificationService }, purchaseOrder, financeUsers] =
        await Promise.all([
            import('@/services/core/notification-service'),
            prisma.purchaseOrder.findUnique({
                where: { id: purchaseOrderId },
                select: {
                    orderNumber: true,
                    supplier: { select: { name: true } },
                },
            }),
            prisma.user.findMany({
                where: { role: 'FINANCE', isActive: true },
                select: { id: true },
            }),
        ]);

    if (!purchaseOrder || financeUsers.length === 0) return;

    const totalAmount = items.reduce(
        (total, item) =>
            total +
            item.receivedQty *
                (item.unitCost instanceof Prisma.Decimal
                    ? item.unitCost.toNumber()
                    : (item.unitCost ?? 0)),
        0,
    );
    await NotificationService.createBulkNotifications(
        financeUsers.map((user) => ({
            userId: user.id,
            type: NotificationType.GOODS_RECEIPT_POSTED,
            title: 'Penerimaan Barang Baru',
            message: `GR untuk ${purchaseOrder.orderNumber} dari ${purchaseOrder.supplier.name} sudah dicatat. Nilai: Rp ${totalAmount.toLocaleString('id-ID')}. Silakan cek jurnal dan invoice.`,
            link: `/warehouse/incoming/${receiptId}`,
            entityType: 'GoodsReceipt',
            entityId: receiptId,
        })),
    );
}

export async function createGoodsReceipt(
    data: CreateGoodsReceiptValues,
    userId: string,
) {
    const year = new Date().getFullYear();
    const prefix = `GR-${year}-`;

    const lastReceipt = await prisma.goodsReceipt.findFirst({
        where: { receiptNumber: { startsWith: prefix } },
        orderBy: { receiptNumber: 'desc' },
        select: { receiptNumber: true },
    });

    let nextNumber = 1;
    if (lastReceipt?.receiptNumber) {
        const numPart = parseInt(lastReceipt.receiptNumber.replace(prefix, ''));
        if (!isNaN(numPart)) nextNumber = numPart + 1;
    }
    const receiptNumber = `${prefix}${nextNumber.toString().padStart(4, '0')}`;

    const canonicalItems = data.items.map((item) => ({
        ...item,
        receivedQty: canonicalizeReceiptQuantity(item.receivedQty).toNumber(),
    }));

    const receipt = await (getTenantDbFromContext() ?? prisma).$transaction(async (tx) => {
        if (data.purchaseOrderId) {
            const locked = await tx.$queryRaw<
                { status: PurchaseOrderStatus }[]
            >`
                SELECT status FROM "PurchaseOrder" WHERE id = ${data.purchaseOrderId} FOR UPDATE`;
            if (locked[0]?.status === PurchaseOrderStatus.CLOSED) {
                throw new BusinessRuleError(
                    'PO sudah ditutup dan tidak dapat menerima barang lagi.',
                    undefined,
                    'INVALID_PO_STATUS',
                );
            }
        }
        // === Atomic Duplicate submission guard (5-min window) ===
        if (data.purchaseOrderId && !data.isMaklon) {
            const recentReceipts =
                tx.goodsReceipt &&
                typeof tx.goodsReceipt.findMany === 'function'
                    ? await tx.goodsReceipt.findMany({
                          where: {
                              purchaseOrderId: data.purchaseOrderId,
                              createdAt: {
                                  gte: new Date(Date.now() - 5 * 60 * 1000),
                              },
                          },
                          include: { items: true },
                      })
                    : await prisma.goodsReceipt.findMany({
                          where: {
                              purchaseOrderId: data.purchaseOrderId,
                              createdAt: {
                                  gte: new Date(Date.now() - 5 * 60 * 1000),
                              },
                          },
                          include: { items: true },
                      });
            const isDuplicate = recentReceipts.some((receipt) => {
                if (receipt.items.length !== canonicalItems.length)
                    return false;
                return canonicalItems.every((item) =>
                    receipt.items.some(
                        (ri) =>
                            ((item.purchaseOrderItemId &&
                                ri.purchaseOrderItemId ===
                                    item.purchaseOrderItemId) ||
                                (!item.purchaseOrderItemId &&
                                    ri.productVariantId ===
                                        item.productVariantId)) &&
                            Number(ri.receivedQty) === Number(item.receivedQty),
                    ),
                );
            });
            if (isDuplicate) {
                throw new BusinessRuleError(
                    'GR yang sama sudah dibuat dalam 5 menit terakhir. Pastikan bukan input ganda.',
                    undefined,
                    'DUPLICATE_RECEIPT',
                );
            }
        }

        // === P0.2: Validate PO + items for standard receipts ===
        let poItems: {
            id: string;
            productVariantId: string;
            quantity: Prisma.Decimal;
            receivedQty: Prisma.Decimal;
            unitPrice: Prisma.Decimal;
            discountPercent?: Prisma.Decimal | null;
            taxPercent?: Prisma.Decimal | null;
            ppnMode?: string | null;
        }[] = [];
        let resolvedItems: {
            productVariantId: string;
            receivedQty: number;
            unitCost: Prisma.Decimal;
            purchaseOrderItemId?: string;
        }[] = [];

        // Validate target location existence and semantic purpose
        const targetLocation = tx.location
            ? await tx.location.findUnique({
                  where: { id: data.locationId },
                  select: {
                      id: true,
                      name: true,
                      locationType: true,
                      packagingOwnerCustomerId: true,
                      locationPurpose: true,
                  },
              })
            : {
                  id: data.locationId,
                  name: 'Target',
                  locationType: 'INTERNAL' as const,
                  packagingOwnerCustomerId: null,
                  locationPurpose: 'GENERAL_PURPOSE' as const,
              };

        if (!targetLocation) {
            throw new BusinessRuleError(
                'Lokasi penerimaan tidak ditemukan.',
                { locationId: data.locationId },
                'INVALID_LOCATION',
            );
        }

        if (targetLocation.packagingOwnerCustomerId && (!data.isMaklon || data.customerId !== targetLocation.packagingOwnerCustomerId)) {
            throw new BusinessRuleError('Pelanggan penerimaan tidak sesuai pemilik lokasi titipan.');
        }
        const isMaklonReceipt = data.isMaklon === true;
        const isCustomerOwnedTarget =
            (targetLocation.locationType as string) === 'CUSTOMER_OWNED';
        const isScrapTarget = targetLocation.locationPurpose === 'SCRAP';

        if (isScrapTarget) {
            throw new BusinessRuleError(
                'Lokasi penerimaan tidak valid (Tujuan lokasi tidak boleh SCRAP atau CUSTOMER_OWNED untuk penerimaan barang).',
                {
                    locationId: data.locationId,
                    locationPurpose: targetLocation.locationPurpose,
                    locationType: targetLocation.locationType,
                },
                'INVALID_LOCATION_PURPOSE',
            );
        }

        if (isCustomerOwnedTarget && !isMaklonReceipt) {
            throw new BusinessRuleError(
                'Lokasi penerimaan tidak valid (Tujuan lokasi tidak boleh SCRAP atau CUSTOMER_OWNED untuk penerimaan barang).',
                {
                    locationId: data.locationId,
                    locationPurpose: targetLocation.locationPurpose,
                    locationType: targetLocation.locationType,
                },
                'INVALID_LOCATION_PURPOSE',
            );
        }

        if (isMaklonReceipt && !isCustomerOwnedTarget) {
            throw new BusinessRuleError(
                'Penerimaan maklon wajib ke lokasi CUSTOMER_OWNED.',
                {
                    locationId: data.locationId,
                    locationPurpose: targetLocation.locationPurpose,
                    locationType: targetLocation.locationType,
                },
                'MAKLON_LOCATION_REQUIRED',
            );
        }

        if (data.purchaseOrderId && !data.isMaklon) {
            const po = await tx.purchaseOrder.findUnique({
                where: { id: data.purchaseOrderId },
                include: {
                    items: true,
                },
            });
            if (!po) {
                throw new BusinessRuleError(
                    'Purchase Order tidak ditemukan.',
                    { purchaseOrderId: data.purchaseOrderId },
                    'NOT_FOUND',
                );
            }
            // Validate PO status is receivable
            if (
                po.status !== PurchaseOrderStatus.SENT &&
                po.status !== PurchaseOrderStatus.PARTIAL_RECEIVED
            ) {
                throw new BusinessRuleError(
                    `PO ${po.orderNumber} tidak dapat diterima (status: ${po.status}). Hanya PO SENT atau PARTIAL_RECEIVED yang bisa diterima.`,
                    {
                        purchaseOrderId: data.purchaseOrderId,
                        status: po.status,
                    },
                    'INVALID_PO_STATUS',
                );
            }

            poItems = po.items || [];

            // Resolve each payload item by purchaseOrderItemId
            const poItemMap = new Map(poItems.map((pi) => [pi.id, pi]));
            for (const item of canonicalItems) {
                if (!item.purchaseOrderItemId) {
                    throw new BusinessRuleError(
                        'purchaseOrderItemId wajib untuk penerimaan PO standar.',
                        { item },
                        'MISSING_PO_ITEM_ID',
                    );
                }
                const poItem = poItemMap.get(item.purchaseOrderItemId);
                if (!poItem) {
                    throw new BusinessRuleError(
                        `Item PO ${item.purchaseOrderItemId} tidak ditemukan di PO ${po.orderNumber}.`,
                        {
                            purchaseOrderItemId: item.purchaseOrderItemId,
                            purchaseOrderId: data.purchaseOrderId,
                        },
                        'INVALID_PO_ITEM',
                    );
                }
                // Use the exact PO item's net acquisition cost (discount + ppnMode/tax),
                // persisted as Decimal(15,4) for inventory/movements; journals round extended net separately.
                // This branch only runs for non-maklon receipts (see guard above).
                resolvedItems.push({
                    productVariantId: poItem.productVariantId,
                    receivedQty: item.receivedQty,
                    unitCost: resolveReceiptNetUnitCost({
                        unitPrice: poItem.unitPrice,
                        discountPercent: poItem.discountPercent,
                        taxPercent: poItem.taxPercent,
                        ppnMode: poItem.ppnMode ?? 'EXCLUDE',
                    }),
                    purchaseOrderItemId: item.purchaseOrderItemId,
                });
            }
        } else {
            // Maklon or walk-in: use item data as-is, always as Decimal
            resolvedItems = canonicalItems.map((item) => ({
                productVariantId: item.productVariantId,
                receivedQty: item.receivedQty,
                unitCost: data.isMaklon
                    ? new Prisma.Decimal(0)
                    : new Prisma.Decimal(item.unitCost ?? 0),
                purchaseOrderItemId: undefined,
            }));
        }

        // Create GR record
        const receiptTx = await tx.goodsReceipt.create({
            data: {
                receiptNumber,
                ...(data.purchaseOrderId
                    ? { purchaseOrderId: data.purchaseOrderId }
                    : {}),
                isMaklon: data.isMaklon ?? false,
                ...(data.customerId ? { customerId: data.customerId } : {}),
                receivedDate: data.receivedDate,
                locationId: data.locationId,
                notes: data.notes,
                createdById: userId,
                items: {
                    create: resolvedItems.map((item) => ({
                        productVariantId: item.productVariantId,
                        receivedQty: item.receivedQty,
                        unitCost: item.unitCost,
                        ...(item.purchaseOrderItemId
                            ? { purchaseOrderItemId: item.purchaseOrderItemId }
                            : {}),
                    })),
                },
            },
            include: { items: true },
        });

        for (let idx = 0; idx < resolvedItems.length; idx++) {
            const item = resolvedItems[idx];
            // Load product to check type
            const variant = await tx.productVariant.findUnique({
                where: { id: item.productVariantId },
                include: { product: true },
            });
            const productType = variant?.product?.productType;

            if (productType === 'FIXED_ASSET') {
                // ===== FIXED ASSET PATH =====
                const poItemId = item.purchaseOrderItemId ?? null;

                await FixedAssetService.createFromGoodsReceipt({
                    tx: tx as never,
                    productVariantId: item.productVariantId,
                    purchaseOrderId: data.purchaseOrderId || null,
                    goodsReceiptId: receiptTx.id,
                    purchaseOrderItemId: poItemId,
                    receivedQty: item.receivedQty,
                    unitCost: data.isMaklon ? 0 : item.unitCost.toNumber(),
                    receivedDate: data.receivedDate,
                    locationId: data.locationId,
                    userId,
                });
            } else {
                // ===== INVENTORY PATH =====
                await InventoryCoreService.incrementStockWithCost(
                    tx,
                    data.locationId,
                    item.productVariantId,
                    item.receivedQty,
                    item.unitCost.toNumber(),
                );

                // Allocate cents from unrounded PO net amounts, not round4 unit
                // costs: journalTotal = round2(net(cum)) - round2(net(prior)).
                let journalTotal: number | undefined;
                if (item.purchaseOrderItemId) {
                    const valuation = poItems.find(
                        (pi) => pi.id === item.purchaseOrderItemId,
                    );
                    if (!valuation) {
                        throw new BusinessRuleError(
                            'Item PO penerimaan tidak ditemukan.',
                            undefined,
                            'INVALID_PO_ITEM',
                        );
                    }
                    const cumQty = await tx.goodsReceiptItem.aggregate({
                        where: {
                            purchaseOrderItemId: item.purchaseOrderItemId,
                        },
                        _sum: { receivedQty: true },
                    });
                    const cum = new Prisma.Decimal(
                        cumQty._sum.receivedQty?.toString() ?? '0',
                    );
                    // `cum` is persisted scale-4 and resolvedItems were
                    // canonicalized to the same scale before any write.
                    const current = new Prisma.Decimal(item.receivedQty);
                    const prior = Prisma.Decimal.max(
                        new Prisma.Decimal(0),
                        cum.minus(current),
                    );
                    journalTotal = resolveReceiptNetTotal(valuation, cum)
                        .minus(resolveReceiptNetTotal(valuation, prior))
                        .toNumber();
                }

                const movement = await tx.stockMovement.create({
                    data: {
                        type: MovementType.PURCHASE,
                        productVariantId: item.productVariantId,
                        toLocationId: data.locationId,
                        quantity: item.receivedQty,
                        cost: item.unitCost,
                        goodsReceiptId: receiptTx.id,
                        packagingOwnerCustomerId: targetLocation.packagingOwnerCustomerId,
                        companyOwned: targetLocation.packagingOwnerCustomerId ? false : undefined,
                        createdById: userId,
                        reference: data.isMaklon
                            ? `GR: ${receiptNumber} for Maklon Customer`
                            : `GR: ${receiptNumber} for PO`,
                    },
                });

                await AccountingService.recordInventoryMovement(
                    movement,
                    tx,
                    journalTotal === undefined ? undefined : { journalTotal },
                );
            }

            // Update PO item receivedQty (both paths)
            if (data.purchaseOrderId) {
                const poItemId = resolvedItems[idx].purchaseOrderItemId;
                if (poItemId) {
                    const poItem = poItems.find((pi) => pi.id === poItemId);
                    if (poItem) {
                        await tx.purchaseOrderItem.update({
                            where: { id: poItem.id },
                            data: {
                                receivedQty: { increment: item.receivedQty },
                            },
                        });
                    }
                } else {
                    // Fallback for maklon or items without purchaseOrderItemId
                    const poItem = await tx.purchaseOrderItem.findFirst({
                        where: {
                            purchaseOrderId: data.purchaseOrderId,
                            productVariantId: item.productVariantId,
                        },
                    });
                    if (poItem) {
                        await tx.purchaseOrderItem.update({
                            where: { id: poItem.id },
                            data: {
                                receivedQty: { increment: item.receivedQty },
                            },
                        });
                    }
                }
            }
        }

        let po = null;
        if (data.purchaseOrderId) {
            const updatedItems = await tx.purchaseOrderItem.findMany({
                where: { purchaseOrderId: data.purchaseOrderId },
            });

            po = await tx.purchaseOrder.findUnique({
                where: { id: data.purchaseOrderId },
            });

            if (po && updatedItems.length > 0) {
                const allReceived = updatedItems.every(
                    (item) =>
                        item.receivedQty.toNumber() >= item.quantity.toNumber(),
                );
                const partialReceived = updatedItems.some(
                    (item) => item.receivedQty.toNumber() > 0,
                );

                let status: PurchaseOrderStatus;
                if (allReceived) {
                    status = PurchaseOrderStatus.RECEIVED;
                } else if (partialReceived) {
                    status = PurchaseOrderStatus.PARTIAL_RECEIVED;
                } else {
                    status =
                        po.status === PurchaseOrderStatus.DRAFT
                            ? PurchaseOrderStatus.SENT
                            : po.status;
                }

                await tx.purchaseOrder.update({
                    where: { id: po.id },
                    data: { status },
                });
            }
        }

        await logActivity({
            userId,
            action: 'RECEIVE_PURCHASE',
            entityType: 'GoodsReceipt',
            entityId: receiptTx.id,
            details: data.isMaklon
                ? `Received maklon materials via GR ${receiptNumber}`
                : `Received items for PO ${po?.orderNumber || ''} via GR ${receiptNumber}`,
            tx,
        });

        if (data.purchaseOrderId) {
            await createDraftBillFromPo(data.purchaseOrderId, userId, { tx });
        }
        return { ...receiptTx, resolvedItems };
    });

    // Notifications are non-financial and run only after receipt/bill/GL commit.
    if (data.purchaseOrderId) {
        await notifyFinanceOfGoodsReceipt(
            receipt.id,
            data.purchaseOrderId,
            receipt.resolvedItems,
        ).catch((err) => {
            logger.error('Failed to notify Finance after goods receipt', {
                error: err,
                module: 'ReceiptsService',
            });
        });
    }

    return receipt;
}

export async function getGoodsReceiptById(id: string) {
    return await prisma.goodsReceipt.findUnique({
        where: { id },
        include: {
            purchaseOrder: {
                include: {
                    supplier: true,
                },
            },
            customer: true,
            location: true,
            createdBy: { select: { name: true } },
            items: {
                include: {
                    productVariant: {
                        include: {
                            product: true,
                        },
                    },
                },
            },
        },
    });
}

export async function getGoodsReceipts(filter?: {
    startDate?: Date;
    endDate?: Date;
    isMaklon?: boolean;
}) {
    const where: Prisma.GoodsReceiptWhereInput = {};

    if (filter?.startDate || filter?.endDate) {
        where.receivedDate = {};
        if (filter.startDate) where.receivedDate.gte = filter.startDate;
        if (filter.endDate) where.receivedDate.lte = filter.endDate;
    }

    if (filter?.isMaklon !== undefined) {
        where.isMaklon = filter.isMaklon;
    }

    return await prisma.goodsReceipt.findMany({
        where,
        include: {
            purchaseOrder: {
                include: {
                    supplier: true,
                },
            },
            customer: true,
            location: true,
            createdBy: { select: { name: true } },
            items: {
                include: {
                    productVariant: true,
                },
            },
            _count: { select: { items: true } },
        },
        orderBy: { receivedDate: 'desc' }, // Changed to receivedDate for better filtering context
    });
}

/**
 * Reverse a GoodsReceipt: decrement inventory, delete stock movements + journal entries,
 * reset PO items receivedQty, and recalculate PO status.
 *
 * Called when a Purchase Invoice is deleted (cascading revert).
 * Must be called within a transaction or will create its own.
 */
export async function reverseGoodsReceipt(
    goodsReceiptId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
    options?: { syncBill?: boolean },
) {
    const run = async (db: Prisma.TransactionClient) => {
        // Lock before reading item quantities; a concurrent receive/close may have committed.
        const lockedPO = await db.$queryRaw<{ status: PurchaseOrderStatus }[]>`
            SELECT status FROM "PurchaseOrder" WHERE id = (
                SELECT "purchaseOrderId" FROM "GoodsReceipt" WHERE id = ${goodsReceiptId}
            ) FOR UPDATE`;
        const gr = await db.goodsReceipt.findUnique({
            where: { id: goodsReceiptId },
            include: {
                items: true,
                movements: true,
                purchaseOrder: {
                    include: { items: true },
                },
            },
        });

        if (!gr) {
            throw new BusinessRuleError(
                `Penerimaan barang ${goodsReceiptId} tidak ditemukan`,
            );
        }

        if (gr.purchaseOrderId && await db.purchasePriceCorrection.findFirst({
            where: { purchaseOrderId: gr.purchaseOrderId },
            select: { id: true },
        })) {
            throw new BusinessRuleError(
                'Penerimaan tidak dapat dibatalkan karena PO sudah memiliki koreksi harga. Minta Finance membuat koreksi harga baru bila diperlukan.',
                { purchaseOrderId: gr.purchaseOrderId },
                'PURCHASE_PRICE_CORRECTED',
            );
        }
        if (await db.atkCostEvidence.count({ where: { movementId: { in: gr.movements.map(m => m.id) } } })) {
            throw new BusinessRuleError('Penerimaan dipakai sebagai bukti koreksi ATK. Minta Finance memeriksa recovery; bukti tidak boleh dihapus.', undefined, 'ATK_EVIDENCE_PROTECTED');
        }

        // 0. Reverse FIXED_ASSET path: delete FixedAsset cards + journal for this GR
        const linkedAssets = await db.fixedAsset.findMany({
            where: { goodsReceiptId },
            select: { id: true, assetCode: true, lastDepreciationDate: true },
        });
        if (linkedAssets.length > 0) {
            // Block if any asset already depreciated. Susulan penyusutan tidak
            // mengisi lastDepreciationDate, jadi jurnalnya ikut diperiksa.
            const depreciationJournal = await db.journalEntry.findFirst({
                where: {
                    referenceId: { in: linkedAssets.map((a) => a.id) },
                    referenceType: 'MANUAL_ENTRY',
                    status: { in: ['POSTED', 'DRAFT'] },
                },
                select: { referenceId: true },
            });
            const depreciated = linkedAssets.find(
                (a) =>
                    a.lastDepreciationDate != null ||
                    a.id === depreciationJournal?.referenceId,
            );
            if (depreciated) {
                throw new BusinessRuleError(
                    `Tidak bisa reverse GR ${gr.receiptNumber}: aset ${depreciated.assetCode} sudah pernah didepresiasi`,
                );
            }
            // Delete asset journal entries (referenceId = GR id, referenceType GOODS_RECEIPT)
            const assetJournals = await db.journalEntry.findMany({
                where: {
                    referenceId: goodsReceiptId,
                    referenceType: 'GOODS_RECEIPT',
                },
                select: { id: true },
            });
            for (const j of assetJournals) {
                await db.journalLine.deleteMany({
                    where: { journalEntryId: j.id },
                });
                await db.journalEntry.delete({ where: { id: j.id } });
            }
            // Fallback: also check journals by asset id? Our GR path journals use referenceId=goodsReceiptId, so above enough.
            // Extra safety: delete any journal referencing the asset itself (if ever created via other path)
            for (const asset of linkedAssets) {
                const aj = await db.journalEntry.findMany({
                    where: { referenceId: asset.id },
                    select: { id: true },
                });
                for (const j of aj) {
                    await db.journalLine.deleteMany({
                        where: { journalEntryId: j.id },
                    });
                    await db.journalEntry.delete({ where: { id: j.id } });
                }
            }
            await db.fixedAsset.deleteMany({ where: { goodsReceiptId } });
        }

        // 1. Reverse inventory + delete stock movements + journal entries
        let reversalInventoryAccountId: string | null = null;
        for (const movement of gr.movements) {
            // Decrement atomically before deleting the movement's evidence.
            if (movement.toLocationId) {
                const qty = new Prisma.Decimal(movement.quantity);
                if (qty.gt(0)) {
                    const locationId = movement.toLocationId;
                    const productVariantId = movement.productVariantId;
                    const updated = await db.inventory.updateMany({
                        where: {
                            locationId,
                            productVariantId,
                            quantity: { gte: qty },
                        },
                        data: { quantity: { decrement: qty } },
                    });
                    if (updated.count !== 1) {
                        const [inventory, variant, location] = await Promise.all([
                            db.inventory.findUnique({
                                where: {
                                    locationId_productVariantId: {
                                        locationId,
                                        productVariantId,
                                    },
                                },
                                select: { quantity: true },
                            }),
                            db.productVariant.findUnique({
                                where: { id: productVariantId },
                                select: { skuCode: true },
                            }),
                            db.location.findUnique({
                                where: { id: locationId },
                                select: { name: true },
                            }),
                        ]);
                        const available = inventory?.quantity.toString() ?? '0';
                        const required = qty.toString();
                        throw new BusinessRuleError(
                            `Penerimaan ${gr.receiptNumber} tidak dapat dibatalkan: ${variant?.skuCode ?? productVariantId} di ${location?.name ?? locationId} tersisa ${available} dari ${required} karena sebagian sudah terpakai atau dipindah. Tagihan pembelian terkait tidak dapat dihapus; minta Finance melakukan koreksi.`,
                            { goodsReceiptId, productVariantId, locationId, available, required },
                            'GR_REVERSAL_STOCK_CONSUMED',
                        );
                    }
                }
            }

            // Find and delete the journal entry created by recordInventoryMovement
            // (referenceType: 'GOODS_RECEIPT', referenceId: movement.id)
            const journalEntry = await db.journalEntry.findFirst({
                where: {
                    referenceId: movement.id,
                    referenceType: 'GOODS_RECEIPT',
                },
                include: { lines: true },
            });

            if (journalEntry) {
                reversalInventoryAccountId ??=
                    journalEntry.lines?.find((line) =>
                        new Prisma.Decimal(line.debit).gt(0),
                    )?.accountId ?? null;
                // Delete journal lines first (cascade should handle this, but be explicit)
                await db.journalLine.deleteMany({
                    where: { journalEntryId: journalEntry.id },
                });
                await db.journalEntry.delete({
                    where: { id: journalEntry.id },
                });
            }

            // Delete CostHistory entries linked to this GR
            await db.costHistory.deleteMany({
                where: { referenceId: goodsReceiptId },
            });

            // Delete the stock movement
            await db.stockMovement.delete({
                where: { id: movement.id },
            });
        }

        // 2. Reset PO items receivedQty
        if (gr.purchaseOrderId && gr.purchaseOrder) {
            for (const grItem of gr.items) {
                // Prefer purchaseOrderItemId matching (P0.2 canonical), fallback to productVariantId
                let poItem = gr.purchaseOrder.items.find(
                    (pi) =>
                        grItem.purchaseOrderItemId &&
                        pi.id === grItem.purchaseOrderItemId,
                );
                if (!poItem) {
                    poItem = gr.purchaseOrder.items.find(
                        (pi) => pi.productVariantId === grItem.productVariantId,
                    );
                }
                if (poItem) {
                    const newReceivedQty = Math.max(
                        0,
                        Number(poItem.receivedQty) - Number(grItem.receivedQty),
                    );
                    await db.purchaseOrderItem.update({
                        where: { id: poItem.id },
                        data: { receivedQty: newReceivedQty },
                    });
                }
            }

            // 3. Recalculate PO status
            const updatedItems = await db.purchaseOrderItem.findMany({
                where: { purchaseOrderId: gr.purchaseOrderId },
            });
            const allReceived = updatedItems.every(
                (item) => Number(item.receivedQty) >= Number(item.quantity),
            );
            const partialReceived = updatedItems.some(
                (item) => Number(item.receivedQty) > 0,
            );

            let status: PurchaseOrderStatus;
            if (lockedPO[0]?.status === PurchaseOrderStatus.CLOSED) {
                status = PurchaseOrderStatus.CLOSED;
            } else if (allReceived) {
                status = PurchaseOrderStatus.RECEIVED;
            } else if (partialReceived) {
                status = PurchaseOrderStatus.PARTIAL_RECEIVED;
            } else {
                // No items received — revert to SENT (the state before GR was created)
                status = PurchaseOrderStatus.SENT;
            }

            await db.purchaseOrder.update({
                where: { id: gr.purchaseOrderId },
                data: { status },
            });
        }

        // 4. Delete GR items (cascade should handle this, but be explicit)
        await db.goodsReceiptItem.deleteMany({
            where: { goodsReceiptId },
        });

        // Removing an earlier receipt can break the telescoping cent allocation
        // of the remaining GR journals. Post a separate, traceable adjustment;
        // never rewrite another receipt's posted journal. Any protected-bill
        // failure below rolls this adjustment back with the entire reversal.
        if (gr.purchaseOrderId) {
            const remainingItems = await db.goodsReceiptItem.findMany({
                where: {
                    purchaseOrderItem: {
                        purchaseOrderId: gr.purchaseOrderId,
                    },
                },
                select: {
                    purchaseOrderItemId: true,
                    receivedQty: true,
                },
            });
            const remainingByPoItem = new Map<string, Prisma.Decimal>();
            for (const item of remainingItems) {
                if (!item.purchaseOrderItemId) continue;
                remainingByPoItem.set(
                    item.purchaseOrderItemId,
                    (
                        remainingByPoItem.get(item.purchaseOrderItemId) ??
                        new Prisma.Decimal(0)
                    ).plus(item.receivedQty),
                );
            }
            const expectedClearing = [...remainingByPoItem.entries()].reduce(
                (total, [poItemId, quantity]) => {
                    const poItem = gr.purchaseOrder?.items.find(
                        (item) => item.id === poItemId,
                    );
                    return poItem
                        ? total.plus(resolveReceiptNetTotal(poItem, quantity))
                        : total;
                },
                new Prisma.Decimal(0),
            );
            const remainingMovements = await db.stockMovement.findMany({
                where: {
                    goodsReceipt: { purchaseOrderId: gr.purchaseOrderId },
                },
                select: { id: true },
            });
            const clearingAccount = await resolveAccount('gr-clearing');
            const postedClearing = await db.journalLine.aggregate({
                where: {
                    accountId: clearingAccount.id,
                    journalEntry: {
                        status: JournalStatus.POSTED,
                        referenceType: ReferenceType.GOODS_RECEIPT,
                        referenceId: {
                            in: [
                                ...remainingMovements.map(
                                    (movement) => movement.id,
                                ),
                                gr.purchaseOrderId,
                            ],
                        },
                    },
                },
                _sum: { debit: true, credit: true },
            });
            const currentClearing = new Prisma.Decimal(
                postedClearing._sum.credit ?? 0,
            ).minus(postedClearing._sum.debit ?? 0);
            const adjustment = expectedClearing.minus(currentClearing);
            if (!adjustment.isZero()) {
                const inventoryAccountId =
                    reversalInventoryAccountId ??
                    (await resolveAccount('inventory')).id;
                const amount = adjustment.abs().toNumber();
                await AccountingService.createJournalEntry(
                    {
                        entryDate: new Date(),
                        description: `GR rounding adjustment after reversal ${gr.receiptNumber}`,
                        reference: `REV-${gr.receiptNumber}`,
                        referenceType: ReferenceType.GOODS_RECEIPT,
                        referenceId: gr.purchaseOrderId,
                        isAutoGenerated: true,
                        status: JournalStatus.POSTED,
                        createdById: userId,
                        lines: [
                            {
                                accountId: inventoryAccountId,
                                debit: adjustment.gt(0) ? amount : 0,
                                credit: adjustment.lt(0) ? amount : 0,
                                description: `Inventory rounding adjustment for ${gr.receiptNumber}`,
                            },
                            {
                                accountId: clearingAccount.id,
                                debit: adjustment.lt(0) ? amount : 0,
                                credit: adjustment.gt(0) ? amount : 0,
                                description: `GR/IR rounding adjustment for ${gr.receiptNumber}`,
                            },
                        ],
                    },
                    db,
                );
            }
        }

        // 5. Delete the GoodsReceipt
        await db.goodsReceipt.delete({
            where: { id: goodsReceiptId },
        });

        await logActivity({
            userId,
            action: 'REVERSE_GOODS_RECEIPT',
            entityType: 'GoodsReceipt',
            entityId: goodsReceiptId,
            details: `Reversed GR ${gr.receiptNumber}${gr.purchaseOrder ? ` for PO ${gr.purchaseOrder.orderNumber}` : ''}`,
            tx: db,
        });

        if (gr.purchaseOrderId && options?.syncBill !== false) {
            await createDraftBillFromPo(gr.purchaseOrderId, userId, { tx: db });
        }

        return {
            success: true,
            receiptNumber: gr.receiptNumber,
            purchaseOrderId: gr.purchaseOrderId ?? null,
        };
    };

    return tx ? run(tx) : (getTenantDbFromContext() ?? prisma).$transaction(run);
}

/**
 * Reverse ALL GoodsReceipts for a PurchaseOrder.
 * Used when a Purchase Invoice is deleted to cascade-revert PO state.
 */
export async function reverseAllGoodsReceiptsForPO(
    purchaseOrderId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
) {
    const run = async (db: Prisma.TransactionClient) => {
        const receipts = await db.goodsReceipt.findMany({
            where: { purchaseOrderId },
            select: { id: true, receiptNumber: true },
        });

        for (const receipt of receipts) {
            await reverseGoodsReceipt(receipt.id, userId, db, {
                syncBill: false,
            });
        }

        return { reversedCount: receipts.length };
    };

    if (tx) {
        return run(tx);
    }
    return (getTenantDbFromContext() ?? prisma).$transaction(run);
}

/**
 * Close a PARTIAL_RECEIVED PO with small discrepancy.
 * Sets receivedQty = quantity for all items, marks PO as RECEIVED.
 * Used when remaining qty is negligible (tolerance/rounding).
 */
export async function closePurchaseOrderWithDiscrepancy(
    purchaseOrderId: string,
    userId: string,
) {
    return (getTenantDbFromContext() ?? prisma).$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId} FOR UPDATE`;
            const po = await tx.purchaseOrder.findUnique({
                where: { id: purchaseOrderId },
                include: {
                    items: {
                        select: {
                            id: true,
                            quantity: true,
                            receivedQty: true,
                            productVariant: {
                                select: {
                                    name: true,
                                    skuCode: true,
                                    primaryUnit: true,
                                },
                            },
                        },
                    },
                },
            });

            if (!po) {
                throw new BusinessRuleError(
                    'Purchase Order tidak ditemukan.',
                    { purchaseOrderId },
                    'PO_NOT_FOUND',
                );
            }

            if (po.status !== PurchaseOrderStatus.PARTIAL_RECEIVED) {
                throw new BusinessRuleError(
                    `PO ${po.orderNumber} tidak bisa ditutup (status: ${po.status}). Hanya PO PARTIAL_RECEIVED yang bisa ditutup.`,
                    { purchaseOrderId, status: po.status },
                    'INVALID_PO_STATUS',
                );
            }

            // Calculate discrepancies for audit log
            const discrepancies = po.items
                .map((item) => {
                    const remaining =
                        Number(item.quantity) - Number(item.receivedQty);
                    return remaining > 0
                        ? {
                              sku: item.productVariant.skuCode,
                              name: item.productVariant.name,
                              unit: item.productVariant.primaryUnit,
                              ordered: Number(item.quantity),
                              received: Number(item.receivedQty),
                              remaining,
                          }
                        : null;
                })
                .filter(Boolean);

            if (discrepancies.length === 0) {
                // No actual discrepancy — just mark as RECEIVED
                await tx.purchaseOrder.update({
                    where: { id: purchaseOrderId },
                    data: { status: PurchaseOrderStatus.RECEIVED },
                });
                return { success: true, discrepancies: [] };
            }

            // Legacy tolerance closure, serialized with commercial closure.
            // Close: set receivedQty = quantity for all items with remaining
            for (const item of po.items) {
                const remaining =
                    Number(item.quantity) - Number(item.receivedQty);
                if (remaining > 0) {
                    await tx.purchaseOrderItem.update({
                        where: { id: item.id },
                        data: { receivedQty: item.quantity },
                    });
                }
            }

            await tx.purchaseOrder.update({
                where: { id: purchaseOrderId },
                data: { status: PurchaseOrderStatus.RECEIVED },
            });

            const detailLines = discrepancies.map(
                (d) =>
                    `${d!.sku} (${d!.name}): selisih ${d!.remaining} ${d!.unit}`,
            );
            await logActivity({
                userId,
                action: 'CLOSE_PURCHASE_DISCREPANCY',
                entityType: 'PurchaseOrder',
                entityId: purchaseOrderId,
                details: `PO ${po.orderNumber} ditutup dengan selisih kecil:\n${detailLines.join('\n')}`,
                tx,
            });

            return { success: true, discrepancies };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
}
