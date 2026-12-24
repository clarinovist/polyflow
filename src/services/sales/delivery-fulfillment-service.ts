import { salesTransactionClient } from './transaction-client';
/**
 * Delivery Fulfillment Service
 *
 * Single source of truth for DO lifecycle:
 *   1. createDeliveryOrderFromSalesOrder → document only (PENDING/LOADING)
 *   2. commitDeliveryShipment → stock OUT + SO ship + draft invoice
 *   3. getDeliveryStockReadiness → per-line available vs needed
 *
 * Replaces the coupled logic in fulfillment-service.ts shipOrder
 * and hardens createManualDeliveryOrder.
 */

import { prisma } from '@/lib/core/prisma';
import {
    SalesOrderStatus,
    ProductType,
    ReservationStatus,
    ReservationType,
    MovementType,
    DeliveryStatus,
    type Prisma,
} from '@prisma/client';
import { logActivity } from '@/lib/tools/audit';
import { InventoryCoreService } from '@/services/inventory/core-service';
import { AccountingService } from '@/services/accounting/accounting-service';
import { InvoiceService } from '@/services/finance/invoice-service';
import {
    BusinessRuleError,
    NotFoundError,
    ConflictError,
} from '@/lib/errors/errors';
import {
    toBusinessDateString,
    normalizeToBusinessDay,
} from '@/lib/utils/timezone';
import { isPeriodOpen } from '@/services/accounting/periods-service';
import { maxDeliveryDocumentDate } from '@/lib/sales/delivery-document-date';

// =============================================================================
// Types
// =============================================================================

interface CreateDeliveryOrderParams {
    salesOrderId: string;
    sourceLocationId: string;
    userId: string;
    carrier?: string;
    trackingNumber?: string;
    notes?: string;
    vehicleId?: string;
    appliedRateType?: string;
    appliedCostRate?: number;
    appliedChargeRate?: number;
    appliedRouteName?: string;
    totalCost?: number;
    totalCharge?: number;
    estimatedWeightKg?: number;
    destinationAddress?: string;
    /**
     * Optional backdate bisnis (akan dinormalisasi ke WIB-midnight).
     * Default = sekarang. Hanya menjadi tanggal dokumen/rencana DO; tanggal
     * commit stok dan invoice ditentukan saat penyerahan aktual.
     */
    deliveryDate?: Date;
    plannedItems?: Array<{
        salesOrderItemId: string;
        plannedQuantity: number;
    }>;
}

export interface StockReadinessLine {
    productVariantId: string;
    productName: string;
    neededQty: number;
    availableQty: number;
    reservedForThisSo: number;
    shortfall: number;
    isReady: boolean;
}

/** SO statuses that allow DO creation (plan D1). */
const ALLOWED_SO_STATUSES_FOR_DO: SalesOrderStatus[] = [
    SalesOrderStatus.CONFIRMED,
    SalesOrderStatus.IN_PRODUCTION,
    SalesOrderStatus.READY_TO_SHIP,
];

/** DO statuses from which commit is allowed. */
const COMMITTABLE_DO_STATUSES: DeliveryStatus[] = [
    DeliveryStatus.PENDING,
    DeliveryStatus.LOADING,
];

// =============================================================================
// createDeliveryOrderFromSalesOrder
// =============================================================================

/**
 * Nomor SJ berikutnya untuk tahun dokumen: angka terbesar + 1, dibandingkan
 * secara numerik (urutan teks salah setelah 9999). Advisory lock ditahan sampai
 * transaksi selesai supaya dua SJ bersamaan tidak memperoleh nomor yang sama.
 */
async function generateDeliveryOrderNumber(
    tx: Prisma.TransactionClient,
    year: number,
): Promise<string> {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext('delivery-order-number'))`;

    const prefix = `DO-${year}-`;
    const issued = await tx.deliveryOrder.findMany({
        where: { orderNumber: { startsWith: prefix } },
        select: { orderNumber: true },
    });
    const highest = issued.reduce((max, { orderNumber }) => {
        const suffix = orderNumber.slice(prefix.length);
        return /^\d+$/.test(suffix) ? Math.max(max, Number(suffix)) : max;
    }, 0);

    return `${prefix}${String(highest + 1).padStart(4, '0')}`;
}

/**
 * Create a Delivery Order from a Sales Order.
 * DO status = PENDING (document only, no stock interaction).
 *
 * Rules:
 * - SO must be CONFIRMED | IN_PRODUCTION | READY_TO_SHIP (D1)
 * - Residual qty (quantity - deliveredQty) must be > 0
 * - Only ONE open DO per SO (D6)
 * - SERVICE items skipped (D12)
 */
export async function createDeliveryOrderFromSalesOrder(
    params: CreateDeliveryOrderParams,
) {
    const {
        salesOrderId,
        sourceLocationId,
        userId,
        carrier,
        trackingNumber,
        notes,
        vehicleId,
        appliedRateType,
        appliedCostRate,
        appliedChargeRate,
        appliedRouteName,
        totalCost,
        totalCharge,
        estimatedWeightKg,
        destinationAddress,
        deliveryDate,
        plannedItems,
    } = params;

    return salesTransactionClient().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId} FOR UPDATE`;
        // 1. Load SO + items with product type
        const salesOrder = await tx.salesOrder.findUnique({
            where: { id: salesOrderId },
            include: {
                items: {
                    include: {
                        productVariant: { include: { product: true } },
                    },
                },
            },
        });

        if (!salesOrder) throw new NotFoundError('Sales Order', salesOrderId);

        // 2. Guard SO status (D1)
        if (!ALLOWED_SO_STATUSES_FOR_DO.includes(salesOrder.status)) {
            throw new BusinessRuleError(
                `Tidak bisa membuat SJ dari SO status ${salesOrder.status}. ` +
                    `Hanya boleh dari: CONFIRMED, IN_PRODUCTION, READY_TO_SHIP.`,
            );
        }

        // 3. Physical lines with residual qty only (D7, D12)
        // If plannedItems provided, use those quantities; otherwise use full residual
        const plannedItemMap = new Map(
            (plannedItems || []).map((pi) => [
                pi.salesOrderItemId,
                pi.plannedQuantity,
            ]),
        );

        const residualLines = salesOrder.items
            .filter(
                (item) =>
                    item.productVariant.product.productType !==
                    ProductType.SERVICE,
            )
            .map((item) => {
                const qty = item.quantity.toNumber();
                const delivered = item.deliveredQty.toNumber();
                const fullResidual =
                    Math.round((qty - delivered) * 10000) / 10000;

                // Use planned quantity if provided, otherwise full residual
                const plannedQty = plannedItemMap.get(item.id);
                const residual =
                    plannedQty !== undefined
                        ? Math.round(plannedQty * 10000) / 10000
                        : fullResidual;

                return { item, residual, fullResidual };
            })
            .filter(({ residual }) => residual > 0);

        if (residualLines.length === 0) {
            throw new BusinessRuleError(
                'Tidak ada item fisik tersisa untuk dikirim (semua SERVICE atau residual = 0).',
            );
        }

        // 3b. Tanggal Surat Jalan (backdate untuk koreksi, default hari ini).
        // Dokumen boleh bertanggal H+1 hari kerja karena truk sering disiapkan
        // sehari sebelumnya; stok dan invoice tetap ikut tanggal penyerahan aktual.
        const effectiveDeliveryDate = deliveryDate
            ? normalizeToBusinessDay(deliveryDate)
            : new Date();
        const maxDeliveryDate = maxDeliveryDocumentDate();
        if (toBusinessDateString(effectiveDeliveryDate) > maxDeliveryDate) {
            throw new BusinessRuleError(
                `Tanggal Surat Jalan maksimal ${maxDeliveryDate} (satu hari kerja ke depan).`,
                { maxDeliveryDate },
                'DELIVERY_DATE_IN_FUTURE',
            );
        }
        if (!(await isPeriodOpen(effectiveDeliveryDate, tx))) {
            throw new BusinessRuleError(
                'Periode jurnal untuk Tanggal Surat Jalan sudah ditutup atau belum tersedia. Periksa periode buku sebelum melanjutkan.',
                { deliveryDate: effectiveDeliveryDate },
                'FISCAL_PERIOD_CLOSED',
            );
        }

        // 4. Check no open DO exists for this SO (D6)
        const openDos = await tx.deliveryOrder.findMany({
            where: {
                salesOrderId,
                status: { in: ['PENDING', 'LOADING'] },
            },
            select: { id: true, orderNumber: true, status: true },
        });

        if (openDos.length > 0) {
            throw new ConflictError(
                `Sudah ada Surat Jalan aktif (${openDos[0].orderNumber} status ${openDos[0].status}). ` +
                    `Buka SJ tersebut untuk melanjutkan, atau batalkan dulu sebelum membuat SJ baru.`,
                {
                    openDoId: openDos[0].id,
                    openDoNumber: openDos[0].orderNumber,
                    openDoStatus: openDos[0].status,
                    salesOrderId,
                },
            );
        }

        // 5. Generate DO number
        const year = Number(
            toBusinessDateString(effectiveDeliveryDate).slice(0, 4),
        );
        const doNumber = await generateDeliveryOrderNumber(tx, year);

        // 6. Create DO with residual physical quantities only
        const deliveryOrder = await tx.deliveryOrder.create({
            data: {
                orderNumber: doNumber,
                salesOrderId,
                sourceLocationId,
                status: 'PENDING',
                deliveryDate: effectiveDeliveryDate,
                carrier,
                trackingNumber,
                notes,
                createdById: userId,
                vehicleId: vehicleId || null,
                appliedRateType: (appliedRateType as never) || null,
                appliedCostRate: appliedCostRate ?? null,
                appliedChargeRate: appliedChargeRate ?? null,
                appliedRouteName: appliedRouteName || null,
                totalCost: totalCost ?? null,
                totalCharge: totalCharge ?? null,
                estimatedWeightKg: estimatedWeightKg ?? null,
                destinationAddress: destinationAddress || null,
                items: {
                    create: residualLines.map(({ item, residual }) => {
                        const factor = item.conversionFactorSnapshot
                            ? item.conversionFactorSnapshot.toNumber()
                            : null;
                        const enteredQty =
                            factor && factor > 0
                                ? Math.round((residual / factor) * 10000) /
                                  10000
                                : residual;
                        return {
                            productVariantId: item.productVariantId,
                            quantity: residual,
                            enteredQuantity: enteredQty,
                            enteredUnit: item.enteredUnit,
                            conversionFactorSnapshot:
                                item.conversionFactorSnapshot,
                        };
                    }),
                },
            },
        });

        await logActivity({
            userId,
            action: 'CREATE_DELIVERY_ORDER',
            entityType: 'DeliveryOrder',
            entityId: deliveryOrder.id,
            details: `Delivery Order ${doNumber} created for SO ${salesOrder.orderNumber} (status PENDING — no stock deducted)`,
            toStatus: 'PENDING',
            tx,
        });

        return deliveryOrder;
    });
}

// =============================================================================
// commitDeliveryShipment
// =============================================================================

/**
 * Commit a Delivery Order: stock OUT + SO shipped + draft invoice.
 * Called when DO transitions to SHIPPED.
 *
 * Rules:
 * - DO must be PENDING or LOADING
 * - Stock: all-or-nothing per DO line (D10, no negative stock)
 * - SERVICE items skipped (D12)
 * - Consumes ACTIVE reservations for this SO first
 * - After stock success: DO → SHIPPED, deliveredQty++, SO → SHIPPED, invoice DRAFT
 */
export async function commitDeliveryShipment(
    deliveryOrderId: string,
    userId: string,
    opts?: {
        trackingNumber?: string;
        carrier?: string;
        actualShipmentDate?: Date;
    },
) {
    const selectedShipmentDate = opts?.actualShipmentDate;
    if (!selectedShipmentDate) {
        throw new BusinessRuleError(
            'Tanggal penyerahan aktual wajib dipilih sebelum barang dikirim.',
        );
    }
    // ponytail: timeout increased from default 15s to 30s — DO with 10+ items was hitting 15040ms (P2028). If 20+ items still timeout, split to 2-phase: stock phase in tx, invoice phase outside.
    let salesOrderIdForInvoice = '';
    let doOrderNumber = '';
    let soOrderNumber = '';
    let invoiceDateForDraft: Date | null = null;
    const result = await salesTransactionClient().$transaction(
        async (tx) => {
            // Serialize revision, receiving, and shipment on the SO before claiming the DO.
            await tx.$queryRaw`SELECT so.id FROM "SalesOrder" so
                JOIN "DeliveryOrder" d ON d."salesOrderId" = so.id
                WHERE d.id = ${deliveryOrderId} FOR UPDATE OF so`;
            // 1. Atomic claim: ensure DO is committable and loadVerifiedAt is set, preventing concurrent double-shipment
            const claim = await tx.deliveryOrder.updateMany({
                where: {
                    id: deliveryOrderId,
                    status: { in: COMMITTABLE_DO_STATUSES },
                    loadVerifiedAt: { not: null },
                },
                data: {
                    updatedAt: new Date(),
                },
            });

            if (claim.count === 0) {
                const check = await tx.deliveryOrder.findUnique({
                    where: { id: deliveryOrderId },
                    select: { status: true, loadVerifiedAt: true },
                });
                if (!check)
                    throw new NotFoundError('Delivery Order', deliveryOrderId);
                if (
                    !COMMITTABLE_DO_STATUSES.includes(
                        check.status as DeliveryStatus,
                    )
                ) {
                    throw new BusinessRuleError(
                        `Tidak bisa commit DO status ${check.status}. ` +
                            `Hanya DO PENDING atau LOADING yang bisa di-commit ke SHIPPED.`,
                    );
                }
                if (!check.loadVerifiedAt) {
                    throw new BusinessRuleError(
                        'Verifikasi muat belum dikunci. Cek qty fisik vs perintah, lalu Kunci Verifikasi sebelum Tandai Dikirim.',
                        { deliveryOrderId },
                    );
                }
                throw new BusinessRuleError(
                    'Delivery Order sedang diproses oleh transaksi lain.',
                );
            }

            // 1b. Load DO + items + SO
            const doRecord = await tx.deliveryOrder.findUnique({
                where: { id: deliveryOrderId },
                include: {
                    items: true,
                    salesOrder: {
                        include: {
                            items: {
                                include: {
                                    productVariant: {
                                        include: { product: true },
                                    },
                                },
                            },
                        },
                    },
                },
            });

            if (!doRecord)
                throw new NotFoundError('Delivery Order', deliveryOrderId);

            // 3. Guard SO status — not CANCELLED
            if (doRecord.salesOrder.status === SalesOrderStatus.CANCELLED) {
                throw new BusinessRuleError(
                    'SO sudah dibatalkan — tidak bisa commit pengiriman.',
                );
            }

            // deliveryDate adalah tanggal dokumen/rencana Surat Jalan. Pengeluaran
            // stok dan invoice mengikuti tanggal penyerahan aktual agar DO yang
            // disiapkan lebih awal tidak memindahkan transaksi ke periode lama.
            const actualShipmentDate =
                normalizeToBusinessDay(selectedShipmentDate);
            if (
                toBusinessDateString(actualShipmentDate) >
                toBusinessDateString(new Date())
            ) {
                throw new BusinessRuleError(
                    'Tanggal penyerahan aktual tidak boleh melebihi hari ini.',
                );
            }
            if (!(await isPeriodOpen(actualShipmentDate, tx))) {
                throw new BusinessRuleError(
                    'Periode jurnal untuk tanggal penyerahan aktual sudah ditutup atau belum tersedia. Periksa periode buku sebelum melanjutkan.',
                    { actualShipmentDate },
                    'FISCAL_PERIOD_CLOSED',
                );
            }

            const { assertInvoiceAllocationKnown } =
                await import('@/services/finance/invoice-snapshot-service');
            await assertInvoiceAllocationKnown(tx, doRecord.salesOrderId);

            // 4. Collect physical items for stock posting
            const soItemMap = new Map(
                doRecord.salesOrder.items.map((item) => [
                    item.productVariantId,
                    item,
                ]),
            );

            if (
                soItemMap.size !== doRecord.salesOrder.items.length ||
                new Set(doRecord.items.map((item) => item.productVariantId))
                    .size !== doRecord.items.length
            ) {
                throw new BusinessRuleError(
                    'Varian duplikat pada SO/SJ. Hubungi admin sebelum mengirim.',
                );
            }
            if (doRecord.salesOrder.priceStatus === 'PENDING') {
                throw new BusinessRuleError(
                    'Harga SO masih menunggu persetujuan.',
                );
            }
            const stockLines: Array<{
                doItem: (typeof doRecord.items)[number];
                soItem: (typeof doRecord.salesOrder.items)[number];
            }> = [];

            for (const doItem of doRecord.items) {
                const soItem = soItemMap.get(doItem.productVariantId);
                if (!soItem)
                    throw new BusinessRuleError(
                        'Item Surat Jalan tidak cocok dengan SO. Revisi muatan dan verifikasi ulang.',
                    );

                const productType = soItem.productVariant.product.productType;
                if (productType === ProductType.SERVICE) continue; // D12: skip SERVICE

                // Validate residual: deliveredQty + DO qty <= SO qty — allow 0 after physical correction
                const needed = doItem.quantity.toNumber();
                if (
                    doItem.verifiedQuantity == null ||
                    Math.abs(Number(doItem.verifiedQuantity) - needed) > 0.00001
                ) {
                    throw new BusinessRuleError(
                        'Muatan telah berubah atau belum diverifikasi. Verifikasi ulang semua baris sebelum mengirim.',
                    );
                }
                if (!Number.isFinite(needed) || needed < 0)
                    throw new BusinessRuleError('Qty muatan tidak valid.');
                if (needed === 0) continue;
                const delivered = soItem.deliveredQty.toNumber();
                const totalQty = soItem.quantity.toNumber();
                if (delivered + needed > totalQty) {
                    throw new BusinessRuleError(
                        `Residual tidak cukup untuk ${soItem.productVariant.product.name}: ` +
                            `delivered(${delivered}) + needed(${needed}) > total(${totalQty})`,
                    );
                }

                stockLines.push({ doItem, soItem });
            }

            if (stockLines.length === 0) {
                throw new BusinessRuleError(
                    'Tidak ada barang yang dimuat. Batalkan Surat Jalan, bukan Tandai Dikirim.',
                );
            }

            // 5. Per physical line: consume reservations + validate + deduct stock
            for (const { doItem, soItem: _soItem } of stockLines) {
                const locationId = doRecord.sourceLocationId;
                const needed = doItem.quantity.toNumber();
                const pvId = doItem.productVariantId;

                // 5a. Consume ACTIVE reservations for this SO
                const reservations = await tx.stockReservation.findMany({
                    where: {
                        referenceId: doRecord.salesOrderId,
                        reservedFor: ReservationType.SALES_ORDER,
                        productVariantId: pvId,
                        status: ReservationStatus.ACTIVE,
                    },
                    orderBy: { createdAt: 'asc' },
                });

                let remaining = needed;
                for (const res of reservations) {
                    if (remaining <= 0) break;
                    const resQty = res.quantity.toNumber();
                    const consume = Math.min(resQty, remaining);

                    if (consume >= resQty) {
                        await tx.stockReservation.update({
                            where: { id: res.id },
                            data: { status: ReservationStatus.FULFILLED },
                        });
                    } else {
                        await tx.stockReservation.update({
                            where: { id: res.id },
                            data: { quantity: { decrement: consume } },
                        });
                    }

                    remaining =
                        Math.round((remaining - consume) * 10000) / 10000;
                }

                // 5b. Validate and lock stock (throws InsufficientStockError).
                // Exclude this SO's own reservation — partial-delivery leftovers stay
                // ACTIVE (decremented, not FULFILLED, see 5a) and must not self-block.
                await InventoryCoreService.validateAndLockStock(
                    tx,
                    locationId,
                    pvId,
                    needed,
                    doRecord.salesOrderId,
                );

                // 5c. Deduct stock
                await InventoryCoreService.deductStock(
                    tx,
                    locationId,
                    pvId,
                    needed,
                );

                // 5d. Create stock movement + accounting
                const movement = await tx.stockMovement.create({
                    data: {
                        type: MovementType.OUT,
                        productVariantId: pvId,
                        fromLocationId: locationId,
                        quantity: needed,
                        salesOrderId: doRecord.salesOrderId,
                        createdById: userId,
                        reference: `Shipment for ${doRecord.salesOrder.orderNumber} via ${doRecord.orderNumber}`,
                        createdAt: actualShipmentDate,
                    },
                });
                await AccountingService.recordInventoryMovement(movement, tx);
            }

            // 6. Update DO → SHIPPED (conditional to ensure single execution)
            const updated = await tx.deliveryOrder.updateMany({
                where: {
                    id: deliveryOrderId,
                    status: { in: COMMITTABLE_DO_STATUSES },
                },
                data: {
                    status: DeliveryStatus.SHIPPED,
                    stockCommittedAt: actualShipmentDate,
                    stockCommittedById: userId,
                    ...(opts?.trackingNumber && {
                        trackingNumber: opts.trackingNumber,
                    }),
                    ...(opts?.carrier && { carrier: opts.carrier }),
                },
            });
            if (updated.count === 0) {
                throw new BusinessRuleError(
                    'Delivery Order telah diubah oleh transaksi lain.',
                );
            }

            // 7. Increment deliveredQty for physical items
            for (const { doItem, soItem } of stockLines) {
                await tx.salesOrderItem.update({
                    where: { id: soItem.id },
                    data: {
                        deliveredQty: { increment: doItem.quantity.toNumber() },
                    },
                });
            }

            // A partial load leaves residual available for the next DO.
            const shippedByVariant = new Map(
                stockLines.map(({ doItem }) => [
                    doItem.productVariantId,
                    doItem.quantity.toNumber(),
                ]),
            );
            const hasResidual = doRecord.salesOrder.items.some(
                (item) =>
                    item.productVariant.product.productType !==
                        ProductType.SERVICE &&
                    Math.round(
                        (item.quantity.toNumber() -
                            item.deliveredQty.toNumber() -
                            (shippedByVariant.get(item.productVariantId) ??
                                0)) *
                            10000,
                    ) > 0,
            );
            const nextOrderStatus = hasResidual
                ? SalesOrderStatus.READY_TO_SHIP
                : SalesOrderStatus.SHIPPED;
            await tx.salesOrder.update({
                where: { id: doRecord.salesOrderId },
                data: { status: nextOrderStatus },
            });

            // 9. Fulfill remaining reservations
            await tx.stockReservation.updateMany({
                where: {
                    referenceId: doRecord.salesOrderId,
                    reservedFor: ReservationType.SALES_ORDER,
                    status: ReservationStatus.FULFILLED,
                },
                data: { status: ReservationStatus.FULFILLED },
            });

            // 10. Audit log (invoice moved outside tx)
            salesOrderIdForInvoice = doRecord.salesOrderId;
            doOrderNumber = doRecord.orderNumber;
            soOrderNumber = doRecord.salesOrder.orderNumber;
            invoiceDateForDraft = actualShipmentDate;

            await logActivity({
                userId,
                action: 'COMMIT_DELIVERY_SHIPMENT',
                entityType: 'DeliveryOrder',
                entityId: deliveryOrderId,
                details:
                    `DO ${doRecord.orderNumber} committed on ${toBusinessDateString(actualShipmentDate)}: ` +
                    `stock OUT for ${stockLines.length} items, SO ${doRecord.salesOrder.orderNumber} → ${nextOrderStatus}.`,
                changes: {
                    deliveryDocumentDate: toBusinessDateString(
                        doRecord.deliveryDate,
                    ),
                    actualShipmentDate:
                        toBusinessDateString(actualShipmentDate),
                },
                fromStatus: doRecord.status as string,
                toStatus: 'SHIPPED',
                tx,
            });

            return { success: true };
        },
        { timeout: 30_000, maxWait: 10_000 },
    );

    // Invoice DRAFT outside main tx to reduce work per transaction (was causing P2028 timeout)
    if (salesOrderIdForInvoice) {
        try {
            await InvoiceService.createDraftInvoiceFromOrder(
                salesOrderIdForInvoice,
                userId,
                { invoiceDate: invoiceDateForDraft ?? new Date() },
            );
            await logActivity({
                userId,
                action: 'INVOICE_DRAFT_FROM_DO',
                entityType: 'DeliveryOrder',
                entityId: deliveryOrderId,
                details: `Invoice DRAFT created for SO ${soOrderNumber} after DO ${doOrderNumber} committed.`,
            });
        } catch (invErr) {
            console.error(
                '[commitDeliveryShipment] invoice creation failed after commit (non-blocking)',
                invErr,
            );
            return { ...result, invoicePending: true };
        }
    }

    return { ...result, invoicePending: false };
}

// =============================================================================
// getDeliveryStockReadiness
// =============================================================================

/**
 * Query helper: per-line available vs needed stock.
 * Used by UI for soft warning banners.
 */
export async function getDeliveryStockReadiness(
    deliveryOrderId: string,
): Promise<StockReadinessLine[]> {
    const doRecord = await prisma.deliveryOrder.findUnique({
        where: { id: deliveryOrderId },
        include: {
            items: {
                include: {
                    productVariant: { include: { product: true } },
                },
            },
        },
    });

    if (!doRecord) return [];

    const lines: StockReadinessLine[] = [];

    for (const item of doRecord.items) {
        const neededQty = item.quantity.toNumber();

        const inventory = await prisma.inventory.findFirst({
            where: {
                locationId: doRecord.sourceLocationId,
                productVariantId: item.productVariantId,
            },
        });
        const onHand = inventory ? inventory.quantity.toNumber() : 0;

        // Get reserved stock for OTHER SOs (not this one)
        const reservations = await prisma.stockReservation.findMany({
            where: {
                locationId: doRecord.sourceLocationId,
                productVariantId: item.productVariantId,
                status: ReservationStatus.ACTIVE,
                referenceId: { not: doRecord.salesOrderId },
            },
        });
        const reservedByOthers = reservations.reduce(
            (sum, r) => sum + r.quantity.toNumber(),
            0,
        );

        const availableQty = Math.max(0, onHand - reservedByOthers);
        const shortfall = Math.max(0, neededQty - availableQty);

        lines.push({
            productVariantId: item.productVariantId,
            productName: item.productVariant.name,
            neededQty,
            availableQty,
            reservedForThisSo: 0, // reserved for THIS SO will be consumed during commit
            shortfall,
            isReady: shortfall === 0,
        });
    }

    return lines;
}
