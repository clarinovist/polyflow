import { salesTransactionClient } from './transaction-client';
import { prisma } from '@/lib/core/prisma';
import { readInvoiceSnapshot } from '@/lib/finance/invoice-snapshot';
import {
    SalesOrderStatus,
    SalesOrderType,
    ReservationType,
    ReservationStatus,
    Prisma,
    ProductType,
    InvoiceStatus,
} from '@prisma/client';
import {
    CreateSalesOrderValues,
    UpdateSalesOrderValues,
} from '@/lib/schemas/sales';
import { logActivity } from '@/lib/tools/audit';
import { updateInvoiceStatus } from '@/services/finance/invoice-lifecycle-service';
import { createStockReservation } from '@/services/inventory/reservation-service';
import { isSalesStockReservationEnabled } from '@/lib/config/stock-reservation-flag';
import { ProductionService } from '@/services/production/production-service';
import { hasTenantModule } from '@/lib/modules/tenant-entitlements';
import { checkCreditLimit } from './credit-service';
import { logger } from '@/lib/config/logger';
import { processOrderItems } from './order-item-processor';
import { unchangedSalesLine, salesEditAuditSnapshot } from './order-edit-diff';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import {
    DISCOUNT_CEILING_SETTING_KEY,
    checkDiscountCeiling,
} from '@/lib/sales/discount-policy';
import { SALES_ORDERS_LIST_ROUTE } from '@/lib/constants/performance';

// ── Discount ceiling helpers (Fase C) ─────────────────────────────────

function decimalToNumberOrNull(val: unknown): number | null {
    if (val == null) return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'object' && val !== null && 'toNumber' in val) {
        const n = (val as { toNumber: () => number }).toNumber();
        return Number.isFinite(n) ? n : null;
    }
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
}

async function resolveCustomerCeiling(
    customerId: string | null | undefined,
): Promise<number | null> {
    if (!customerId) return null;
    try {
        const row = await prisma.customer.findUnique({
            where: { id: customerId },
            select: { maxDiscountPercent: true },
        });
        return decimalToNumberOrNull(
            (row as { maxDiscountPercent?: unknown } | null)
                ?.maxDiscountPercent,
        );
    } catch {
        return null;
    }
}

async function resolveTenantCeiling(): Promise<number | null> {
    try {
        const row = await prisma.appSetting.findUnique({
            where: { key: DISCOUNT_CEILING_SETTING_KEY },
        });
        if (!row?.value) return null;
        // value is stored as plain string decimal
        const n = Number(row.value);
        if (!Number.isFinite(n) || n < 0) return null;
        return n;
    } catch {
        return null;
    }
}

function maxDiscountPercentInItems(
    items: { discountPercent?: number | null }[],
): number {
    let max = 0;
    for (const it of items) {
        const d = Number(it.discountPercent ?? 0);
        if (Number.isFinite(d) && d > max) max = d;
    }
    return max;
}

// ── Confirm Order types ──────────────────────────────────────────────
type ConfirmOrderWarning = {
    code:
        | 'MISSING_DEFAULT_BOM'
        | 'WO_CREATE_FAILED'
        | 'FG_DEMAND_QUEUED'
        | 'SELL_TO_STOCK';
    productVariantIds: string[];
    productNames: string[];
    message: string;
};

type ShortageEntry = {
    productVariantId: string;
    quantity: number;
    productType: ProductType;
};

/**
 * Jenis produk yang tidak pernah diproduksi sendiri. Kekurangan stok untuk mereka
 * bukan permintaan produksi: tidak boleh masuk perhitungan BOM/WO maupun ditujukan
 * ke Papan Permintaan FG (papan itu sudah menyaring ketiganya), cukup memberi sinyal
 * "jual sesuai stok yang tersedia".
 * SERVICE sudah dilewati sebelum perhitungan stok; SCRAP = affal; RAW_MATERIAL = bahan baku.
 */
const NON_PRODUCEABLE_TYPES = new Set<ProductType>([
    ProductType.SERVICE,
    ProductType.SCRAP,
    ProductType.RAW_MATERIAL,
]);

export type ConfirmOrderResult = {
    orderId: string;
    status: SalesOrderStatus;
    shortageCount: number;
    productionOrdersCreated: number;
    warnings: ConfirmOrderWarning[];
};

async function validateMaklonSourceLocation(
    sourceLocationId: string,
    orderType: SalesOrderType,
) {
    if (orderType !== SalesOrderType.MAKLON_JASA) {
        return;
    }

    const sourceLocation = await prisma.location.findUnique({
        where: { id: sourceLocationId },
        select: { id: true, locationType: true, name: true },
    });

    if (!sourceLocation) {
        throw new NotFoundError('Location', sourceLocationId);
    }

    if (sourceLocation.locationType !== 'CUSTOMER_OWNED') {
        throw new BusinessRuleError(
            `Maklon Jasa orders must use a customer-owned warehouse. '${sourceLocation.name}' is not a customer-owned location.`,
            {
                locationId: sourceLocationId,
                locationName: sourceLocation.name,
                requiredType: 'CUSTOMER_OWNED',
            },
            'CUSTOMER_OWNED_LOCATION_REQUIRED',
        );
    }
}

export async function getOrders(filters?: {
    customerId?: string;
    includeItems?: boolean;
    startDate?: Date;
    endDate?: Date;
    demandType?: 'customer' | 'legacy-internal';
    /** Single order type (legacy) */
    orderType?: 'MAKE_TO_STOCK' | 'MAKE_TO_ORDER' | 'MAKLON_JASA';
    /** Multiple order types (orthogonal filter) */
    orderTypes?: Array<'MAKE_TO_STOCK' | 'MAKE_TO_ORDER' | 'MAKLON_JASA'>;
    paymentState?: 'outstanding' | 'paid' | 'no_invoice';
    statusFilter?: SalesOrderStatus[];
    followUpDue?: boolean;
}) {
    const where: Prisma.SalesOrderWhereInput = {};

    // Order type filter — support single (legacy) or multi (new)
    if (filters?.orderTypes && filters.orderTypes.length > 0) {
        where.orderType = { in: filters.orderTypes };
    } else if (filters?.orderType) {
        where.orderType = filters.orderType;
    }

    if (filters?.demandType === 'customer') {
        where.customerId = { not: null };
    } else if (filters?.demandType === 'legacy-internal') {
        where.customerId = null;
    }

    // A concrete customer is more specific than the broad demand type.
    if (filters?.customerId) where.customerId = filters.customerId;

    if (filters?.startDate && filters?.endDate) {
        where.orderDate = {
            gte: filters.startDate,
            lte: filters.endDate,
        };
    }

    // Payment state filter
    if (filters?.paymentState === 'outstanding') {
        where.invoices = {
            some: {
                status: {
                    in: [
                        InvoiceStatus.UNPAID,
                        InvoiceStatus.PARTIAL,
                        InvoiceStatus.OVERDUE,
                    ],
                },
            },
        };
    } else if (filters?.paymentState === 'paid') {
        // Fully paid: at least one PAID invoice, and no open/draft invoices.
        // CANCELLED invoices are ignored (allowed alongside PAID).
        where.invoices = {
            some: {
                status: InvoiceStatus.PAID,
            },
            none: {
                status: {
                    in: [
                        InvoiceStatus.UNPAID,
                        InvoiceStatus.PARTIAL,
                        InvoiceStatus.OVERDUE,
                        InvoiceStatus.DRAFT,
                    ],
                },
            },
        };
    } else if (filters?.paymentState === 'no_invoice') {
        where.invoices = { none: {} };
    }

    if (filters?.statusFilter && filters.statusFilter.length > 0) {
        where.status = { in: filters.statusFilter };
    }

    if (filters?.followUpDue) {
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);
        where.nextFollowUpDate = { not: null, lte: todayEnd };
        // follow-up only relevant in quotation phase — if status not already constrained, narrow to quotation
        if (!where.status) {
            where.status = {
                in: [
                    SalesOrderStatus.QUOTATION,
                    SalesOrderStatus.QUOTATION_SENT,
                ],
            };
        }
    }

    const include: Prisma.SalesOrderInclude = {
        customer: true,
        sourceLocation: true,
        invoices: {
            select: {
                id: true,
                invoiceNumber: true,
                status: true,
                totalAmount: true,
                paidAmount: true,
                creditedAmount: true,
                priceAdjustmentAmount: true,
                invoiceDate: true,
                dueDate: true,
            },
            orderBy: { invoiceDate: 'desc' },
        },
        _count: {
            select: {
                items: true,
                productionOrders: true,
            },
        },
    };

    if (filters?.includeItems) {
        include.items = {
            include: {
                productVariant: {
                    include: {
                        product: true,
                    },
                },
            },
        };
        // Needed by Create SJ dialog: exclude SO that already have open DO
        include.deliveryOrders = {
            select: { id: true, orderNumber: true, status: true },
            where: { status: { in: ['PENDING', 'LOADING'] } },
        };
    }

    const queryStartedAt = performance.now();
    const orders = await prisma.salesOrder.findMany({
        where,
        include,
        orderBy: { orderDate: 'desc' },
    });

    const durationMs = Math.round(performance.now() - queryStartedAt);
    // Fire-and-forget — recording the sample must not add latency to this
    // response. Failure here is non-fatal (see docs/plan/2026-08-12-extend-performance-metrics-list-routes.md).
    prisma.performanceMetric
        .create({ data: { route: SALES_ORDERS_LIST_ROUTE, durationMs } })
        .catch((error) =>
            logger.error('Failed to record performance metric', {
                module: 'sales',
                error,
            }),
        );

    return orders;
}

export async function getOrderById(id: string) {
    return await prisma.salesOrder.findUnique({
        where: { id },
        include: {
            customer: true,
            sourceLocation: true,
            items: {
                include: {
                    productVariant: {
                        include: {
                            product: true,
                        },
                    },
                },
            },
            movements: {
                orderBy: { createdAt: 'desc' },
            },
            productionOrders: true,
            invoices: true,
            deliveryOrders: {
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
            createdBy: {
                select: { name: true },
            },
            salesRep: {
                select: { id: true, name: true },
            },
            // Keterangan per item (read-only): agregat retur per varian.
            // Status CANCELLED diabaikan di aggregateReturnedQtyByVariant.
            salesReturns: {
                select: {
                    id: true,
                    returnNumber: true,
                    status: true,
                    items: {
                        select: {
                            productVariantId: true,
                            returnedQty: true,
                        },
                    },
                },
                orderBy: { returnDate: 'desc' },
            },
        },
    });
}

export async function createOrder(
    data: CreateSalesOrderValues,
    userId: string,
) {
    const year = new Date().getFullYear();
    const prefix = `SO-${year}-`;

    const lastOrder = await prisma.salesOrder.findFirst({
        where: { orderNumber: { startsWith: prefix } },
        orderBy: { orderNumber: 'desc' },
        select: { orderNumber: true },
    });

    let nextNumber = 1;
    if (lastOrder?.orderNumber) {
        const numPart = parseInt(lastOrder.orderNumber.replace(prefix, ''));
        if (!isNaN(numPart)) nextNumber = numPart + 1;
    }

    const orderNumber = `${prefix}${nextNumber.toString().padStart(4, '0')}`;

    // Normalize empty string to null for Prisma
    const sourceLocationId = data.sourceLocationId || null;

    await validateMaklonSourceLocation(sourceLocationId || '', data.orderType);

    const {
        totalAmount,
        totalDiscount,
        totalTax,
        items: itemsWithTotals,
    } = await processOrderItems(data.items, data.orderType);

    const isQuotation = data.intent === 'quotation';

    // Credit check only for order intent (quotation = softwarn only)
    if (!isQuotation && data.customerId) {
        await checkCreditLimit(data.customerId, totalAmount);
    }

    const shippingCost = data.shippingCost || 0;
    const finalTotal = totalAmount + shippingCost;

    // ── Resolve salesRepId: explicit override > default from CustomerSalesAssignment > null ──
    let salesRepId: string | null = data.salesRepId ?? null;
    if (salesRepId === null && data.customerId) {
        const primaryAssignment =
            await prisma.customerSalesAssignment.findFirst({
                where: {
                    customerId: data.customerId,
                    isPrimary: true,
                    unassignedAt: null,
                },
                select: { userId: true },
            });
        salesRepId = primaryAssignment?.userId ?? null;
    }

    // Determine initial status and priceStatus
    const initialStatus = isQuotation
        ? SalesOrderStatus.QUOTATION
        : SalesOrderStatus.DRAFT;

    // ── priceStatus sources (union: zero price OR discount over ceiling) ──
    const hasZeroPrice = itemsWithTotals.some(
        (item) => Number(item.unitPrice) <= 0,
    );
    const maxDiscount = maxDiscountPercentInItems(itemsWithTotals);
    let discountOverCeiling = false;
    if (maxDiscount > 0) {
        const [customerCeiling, tenantCeiling] = await Promise.all([
            resolveCustomerCeiling(data.customerId),
            resolveTenantCeiling(),
        ]);
        const ceilingCheck = checkDiscountCeiling({
            discountPercent: maxDiscount,
            customerCeiling,
            tenantCeiling,
        });
        if (!ceilingCheck.allowed) discountOverCeiling = true;
    }

    const needsPending = hasZeroPrice || discountOverCeiling;
    // priceStatus: PENDING if zero price OR discount over ceiling
    //   - quotation: PENDING vs PROVISIONAL
    //   - order (DRAFT): PENDING vs stays null/undefined (caught at confirm gate)
    const priceStatus: 'PENDING' | 'PROVISIONAL' | undefined = isQuotation
        ? needsPending
            ? ('PENDING' as const)
            : ('PROVISIONAL' as const)
        : needsPending
          ? ('PENDING' as const)
          : undefined;

    const order = await prisma.salesOrder.create({
        data: {
            orderNumber,
            customerId: data.customerId ? data.customerId : undefined,
            sourceLocationId: sourceLocationId,
            orderDate: data.orderDate,
            expectedDate: data.expectedDate,
            orderType: data.orderType,
            notes: data.notes,
            totalAmount: finalTotal,
            discountAmount: totalDiscount,
            taxAmount: totalTax,
            shippingCost: shippingCost > 0 ? shippingCost : null,
            status: initialStatus,
            createdById: userId,
            salesRepId: salesRepId,
            // ── Quotation commercial fields ──
            validUntil: data.validUntil ?? undefined,
            subject: data.subject ?? undefined,
            paymentTerms: data.paymentTerms ?? undefined,
            shippingTerms: data.shippingTerms ?? undefined,
            termsConditions: data.termsConditions ?? undefined,
            nextFollowUpDate: data.nextFollowUpDate ?? undefined,
            priceStatus: priceStatus ?? undefined,
            items: {
                create: itemsWithTotals.map((item) => ({
                    productVariantId: item.productVariantId,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    isFreeItem: item.isFreeItem ?? false,
                    enteredQuantity: item.enteredQuantity,
                    enteredUnit: item.enteredUnit,
                    conversionFactorSnapshot: item.conversionFactorSnapshot,
                    enteredUnitPrice: item.enteredUnitPrice,
                    discountPercent: item.discountPercent,
                    taxPercent: item.taxPercent,
                    taxAmount: item.taxAmount,
                    subtotal: item.subtotal,
                    dppOtherAmount: item.dppOtherAmount,
                    ppnMode: item.ppnMode,
                })),
            },
        },
        include: { items: true },
    });

    await logActivity({
        userId,
        action: isQuotation ? 'QUOTATION_CREATED' : 'SALES_ORDER_CREATED',
        entityType: 'SalesOrder',
        entityId: order.id,
        details: isQuotation
            ? `Penawaran ${orderNumber} dibuat. Total: ${finalTotal}`
            : `Sales Order ${orderNumber} created. Total: ${finalTotal}`,
    });

    return order;
}

export async function updateOrder(
    data: UpdateSalesOrderValues,
    userId: string,
) {
    // Load current order with items, invoices, and delivery orders for validation
    const currentOrder = await prisma.salesOrder.findUnique({
        where: { id: data.id },
        include: {
            items: true,
            invoices: {
                select: { id: true, status: true, commercialSnapshot: true },
            },
            deliveryOrders: { select: { id: true, status: true } },
        },
    });

    if (!currentOrder) {
        throw new NotFoundError('Sales Order', data.id);
    }

    if (data.expectedUpdatedAt && data.expectedUpdatedAt.getTime() !== currentOrder.updatedAt.getTime()) {
        throw new BusinessRuleError('SO telah berubah sejak halaman dibuka. Muat ulang sebelum menyimpan.');
    }
    const status = currentOrder.status;

    // === STATUS-BASED VALIDATION ===

    // Terminal / non-editable statuses
    if (
        status === SalesOrderStatus.SHIPPED ||
        status === SalesOrderStatus.DELIVERED ||
        status === SalesOrderStatus.CANCELLED ||
        status === SalesOrderStatus.QUOTATION_REJECTED ||
        status === SalesOrderStatus.QUOTATION_EXPIRED
    ) {
        throw new BusinessRuleError(
            `Cannot edit Sales Order with status ${status}.`,
            { status, orderId: data.id },
            'INVALID_ORDER_STATUS',
        );
    }

    if (
        currentOrder.deliveryOrders.some((delivery) =>
            ['PENDING', 'LOADING'].includes(delivery.status),
        )
    ) {
        throw new BusinessRuleError(
            'Ada Surat Jalan aktif. Gunakan Revisi muatan / barang di detail Surat Jalan agar SO dan SJ diperbarui bersama.',
        );
    }
    if (
        currentOrder.invoices.some(
            (invoice) =>
                invoice.status !== 'CANCELLED' &&
                invoice.commercialSnapshot == null,
        )
    ) {
        throw new BusinessRuleError(
            'Invoice historis belum memiliki snapshot rincian. Periksa Finance sebelum merevisi SO.',
        );
    }
    const billed = new Map<string, number>();
    for (const invoice of currentOrder.invoices.filter(
        (i) => !['DRAFT', 'CANCELLED'].includes(i.status),
    )) {
        for (const item of readInvoiceSnapshot(invoice.commercialSnapshot)
            ?.items ?? []) {
            billed.set(
                item.sourceItemId,
                (billed.get(item.sourceItemId) ?? 0) + item.quantity,
            );
        }
    }
    if (
        currentOrder.items.some((item) => {
            const submitted = data.items.find((line) => line.id === item.id);
            const quantity = billed.get(item.id) ?? 0;
            return (
                quantity > 0 &&
                (!submitted ||
                    submitted.productVariantId !== item.productVariantId ||
                    submitted.quantity < quantity ||
                    submitted.unitPrice !== Number(item.unitPrice) ||
                    (submitted.discountPercent ?? 0) !==
                        Number(item.discountPercent ?? 0) ||
                    (submitted.taxPercent ?? 0) !==
                        Number(item.taxPercent ?? 0) ||
                    (submitted.ppnMode ?? 'EXCLUDE') !== item.ppnMode)
            );
        })
    )
        throw new BusinessRuleError(
            'Qty/barang sudah ditagihkan. Selesaikan koreksi invoice melalui Finance sebelum mengurangi pesanan.',
        );
    const hasInvoices = currentOrder.invoices.length > 0;
    for (const existing of currentOrder.items.filter(
        (item) => Number(item.deliveredQty) > 0,
    )) {
        const submitted = data.items.find((item) => item.id === existing.id);
        if (
            !submitted ||
            submitted.productVariantId !== existing.productVariantId ||
            submitted.unitPrice !== Number(existing.unitPrice) ||
            (submitted.discountPercent ?? 0) !==
                Number(existing.discountPercent ?? 0) ||
            (submitted.taxPercent ?? 0) !== Number(existing.taxPercent ?? 0) ||
            (submitted.ppnMode ?? 'EXCLUDE') !== (existing.ppnMode ?? 'EXCLUDE')
        ) {
            throw new BusinessRuleError(
                'Barang dan harga/pajak yang sudah dikirim tidak boleh diganti atau dihapus. Gunakan revisi muatan untuk pengiriman berikutnya.',
            );
        }
    }

    // Build a map of existing items by id for comparison
    const existingItemsMap = new Map(
        currentOrder.items.map((item) => [item.id, item]),
    );

    const suppliedIds = data.items.flatMap(item => item.id ? [item.id] : []);
    if (new Set(suppliedIds).size !== suppliedIds.length || suppliedIds.some(id => !existingItemsMap.has(id))) {
        throw new BusinessRuleError('ID item tidak valid untuk Sales Order ini. Muat ulang sebelum mengedit.');
    }
    // Validate each submitted item
    for (const submittedItem of data.items) {
        const existingItem = submittedItem.id
            ? existingItemsMap.get(submittedItem.id)
            : undefined;

        if (existingItem) {
            const deliveredQty = Number(existingItem.deliveredQty);

            // If item has been delivered, quantity cannot be reduced below deliveredQty
            if (deliveredQty > 0 && submittedItem.quantity < deliveredQty) {
                throw new BusinessRuleError(
                    `Qty cannot be less than ${deliveredQty} (already delivered).`,
                    { deliveredQty, submittedQty: submittedItem.quantity },
                );
            }

            // If invoices exist, unit price cannot change (would mismatch invoice)
            if (
                hasInvoices &&
                submittedItem.unitPrice !== Number(existingItem.unitPrice)
            ) {
                throw new BusinessRuleError(
                    'Unit price cannot be changed because invoices already exist for this order.',
                    { orderId: data.id },
                );
            }
        }
    }

    // Normalize empty string to null for Prisma
    const sourceLocationId = data.sourceLocationId || null;

    await validateMaklonSourceLocation(
        sourceLocationId || '',
        currentOrder.orderType,
    );

    const {
        totalAmount,
        totalDiscount,
        totalTax,
        items: itemsWithTotals,
    } = await processOrderItems(data.items, currentOrder.orderType, currentOrder.items);

    if (data.customerId) {
        await checkCreditLimit(data.customerId, totalAmount);
    }

    const shippingCost = data.shippingCost || 0;
    const finalTotal = totalAmount + shippingCost;

    // ── Fase C: discount ceiling → PENDING (same union as createOrder) ──
    let discountCeilingPending = false;
    const maxDiscountUpdate = maxDiscountPercentInItems(itemsWithTotals);
    if (maxDiscountUpdate > 0) {
        // Use customerId from payload if present, otherwise from current order
        const custIdForCeiling =
            (data as { customerId?: string | null }).customerId ??
            currentOrder.customerId ??
            null;
        const [customerCeilingUpd, tenantCeilingUpd] = await Promise.all([
            resolveCustomerCeiling(custIdForCeiling),
            resolveTenantCeiling(),
        ]);
        const ceilingCheck = checkDiscountCeiling({
            discountPercent: maxDiscountUpdate,
            customerCeiling: customerCeilingUpd,
            tenantCeiling: tenantCeilingUpd,
        });
        if (!ceilingCheck.allowed) discountCeilingPending = true;
    }
    const hasZeroPriceUpdate = itemsWithTotals.some(
        (it) => Number(it.unitPrice) <= 0,
    );
    const needsPendingUpdate = discountCeilingPending || hasZeroPriceUpdate;

    return await salesTransactionClient().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${data.id} FOR UPDATE`;
        const fresh = await tx.salesOrder.findUnique({
            where: { id: data.id },
            include: {
                deliveryOrders: { select: { status: true } },
                invoices: { select: { id: true, status: true } },
                items: true,
            },
        });
        if (
            !fresh ||
            fresh.status !== currentOrder.status ||
            JSON.stringify(
                fresh.invoices.map((i) => [i.id, i.status]).sort(),
            ) !==
                JSON.stringify(
                    currentOrder.invoices.map((i) => [i.id, i.status]).sort(),
                ) ||
            fresh.updatedAt?.getTime() !== currentOrder.updatedAt?.getTime() ||
            JSON.stringify([...fresh.items].sort((a, b) => a.id.localeCompare(b.id))) !== JSON.stringify([...currentOrder.items].sort((a, b) => a.id.localeCompare(b.id))) ||
            fresh.deliveryOrders.some((delivery) =>
                ['PENDING', 'LOADING'].includes(delivery.status),
            )
        ) {
            throw new BusinessRuleError(
                'SO atau Surat Jalan telah berubah. Muat ulang sebelum mengedit.',
            );
        }
        // ── Diff by item id (bukan delete-all-then-recreate) ──────────────
        // Pola lama menghapus item undelivered lalu membuat ULANG seluruh
        // payload. Tiga akibatnya:
        //  (A) baris dengan deliveredQty > 0 tidak ikut terhapus tapi tetap
        //      dibuat ulang → tiap edit SO yang terkirim sebagian
        //      menggandakan baris tersebut;
        //  (B) pemetaan payload→record lama memakai productVariantId,
        //      padahal validasi di atas memakai id — dua baris dengan varian
        //      sama membuat deliveredQty tertukar;
        //  (C) id item selalu baru, sehingga FK DeliveryScheduleOrderItem
        //      .salesOrderItemId (tanpa onDelete: Cascade) putus.
        //
        // itemsWithTotals berurutan sama dengan data.items (processOrderItems
        // memakai items.map), jadi pasangkan by index — bukan by varian.
        // Plan: docs/plan/2026-08-22-edit-item-so-sales-field.md
        const submittedIds = new Set(
            data.items
                .map((item) => item.id)
                .filter((id): id is string => Boolean(id)),
        );

        // Item existing yang tidak dikirim ulang: hanya boleh dihapus bila
        // belum pernah terkirim. Baris dengan deliveredQty > 0 dipertahankan
        // karena barangnya sudah keluar gudang.
        const removableItemIds = currentOrder.items
            .filter(
                (item) =>
                    !submittedIds.has(item.id) &&
                    Number(item.deliveredQty) === 0,
            )
            .map((item) => item.id);

        if (removableItemIds.length > 0) {
            await tx.salesOrderItem.deleteMany({
                where: { id: { in: removableItemIds } },
            });
        }

        const itemFields = (item: (typeof itemsWithTotals)[number]) => ({
            productVariantId: item.productVariantId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            isFreeItem: item.isFreeItem ?? false,
            enteredQuantity: item.enteredQuantity ?? null,
            enteredUnit: item.enteredUnit ?? null,
            conversionFactorSnapshot: item.conversionFactorSnapshot ?? null,
            enteredUnitPrice: item.enteredUnitPrice ?? null,
            discountPercent: item.discountPercent,
            taxPercent: item.taxPercent,
            taxAmount: item.taxAmount,
            subtotal: item.subtotal,
            dppOtherAmount: item.dppOtherAmount,
            ppnMode: item.ppnMode,
        });

        const itemsToCreate: ReturnType<typeof itemFields>[] = [];

        for (let i = 0; i < itemsWithTotals.length; i++) {
            const processed = itemsWithTotals[i];
            const submitted = data.items[i];
            const existingRecord = submitted?.id
                ? existingItemsMap.get(submitted.id)
                : undefined;

            if (existingRecord) {
                // Preserve unrelated item timestamps, snapshots and stored rounding.
                if (unchangedSalesLine(existingRecord, submitted)) continue;
                // Update in place — id tetap, deliveredQty tidak disentuh.
                await tx.salesOrderItem.update({
                    where: { id: existingRecord.id },
                    data: itemFields(processed),
                });
            } else {
                itemsToCreate.push(itemFields(processed));
            }
        }

        // ── Fase C: resolve priceStatus correction for update ──────
        // - needsPendingUpdate → PENDING (new violation)
        // - previous PENDING but now fixed → auto-clear: PROVISIONAL for
        //   quotation-phase orders, null-ish (FINAL gate cleared) for draft.
        //   ponytail: if business wants fix still require approval, change
        //   this branch to keep PENDING until explicit approve.
        const currentPriceStatus = (
            currentOrder as { priceStatus?: string | null }
        ).priceStatus;
        let nextPriceStatus: 'PENDING' | 'PROVISIONAL' | null | undefined;
        if (needsPendingUpdate) {
            nextPriceStatus = 'PENDING';
        } else if (currentPriceStatus === 'PENDING') {
            // Fixed — auto-clear
            const isQuot =
                currentOrder.status === SalesOrderStatus.QUOTATION ||
                currentOrder.status === SalesOrderStatus.QUOTATION_SENT;
            nextPriceStatus = isQuot ? 'PROVISIONAL' : null;
        } else {
            nextPriceStatus = undefined; // leave as-is
        }

        const updated = await tx.salesOrder.update({
            where: { id: data.id },
            data: {
                customerId: data.customerId,
                salesRepId: data.salesRepId,
                sourceLocationId: sourceLocationId,
                orderDate: data.orderDate,
                expectedDate: data.expectedDate,
                notes: data.notes,
                totalAmount: finalTotal,
                discountAmount: totalDiscount,
                taxAmount: totalTax,
                shippingCost: shippingCost > 0 ? shippingCost : null,
                ...(nextPriceStatus !== undefined
                    ? {
                          priceStatus:
                              nextPriceStatus === null
                                  ? null
                                  : (nextPriceStatus as
                                        | 'PENDING'
                                        | 'PROVISIONAL'),
                      }
                    : {}),
                // ── Quotation commercial fields ──
                validUntil: data.validUntil ?? undefined,
                subject: data.subject ?? undefined,
                paymentTerms: data.paymentTerms ?? undefined,
                shippingTerms: data.shippingTerms ?? undefined,
                termsConditions: data.termsConditions ?? undefined,
                nextFollowUpDate: data.nextFollowUpDate ?? undefined,
                items: {
                    create: itemsToCreate,
                },
            },
            include: { items: true },
        });
        await logActivity({
            userId, action: 'SALES_ORDER_UPDATED', entityType: 'SalesOrder', entityId: data.id,
            details: 'Sales Order revised; quantities, prices and unit snapshots recorded before/after.',
            changes: { before: salesEditAuditSnapshot(currentOrder), after: salesEditAuditSnapshot(updated) },
            tx,
        });
        return updated;
    });
}

export async function confirmOrder(
    id: string,
    userId: string,
): Promise<ConfirmOrderResult> {
    const order = await prisma.salesOrder.findUnique({
        where: { id },
        include: {
            items: {
                include: {
                    productVariant: {
                        include: { product: true },
                    },
                },
            },
        },
    });

    if (!order) throw new NotFoundError('Sales Order', id);
    if (order.status !== SalesOrderStatus.DRAFT) {
        throw new BusinessRuleError('Only draft orders can be confirmed', {
            status: order.status,
        });
    }

    // ── PriceStatus gate (Fase B): PENDING must be approved first ─────
    // This is intentionally before any other mutation or side-effect so that
    // the caller gets a clean rejection with zero DB writes.
    if ((order as { priceStatus?: string | null }).priceStatus === 'PENDING') {
        throw new BusinessRuleError(
            'Harga belum final — perlu di-approve dulu sebelum order bisa dikonfirmasi.',
            { orderId: id, priceStatus: 'PENDING' },
            'PRICE_NOT_FINAL',
        );
    }

    if (!order.customerId) {
        throw new BusinessRuleError(
            'Sales Order without customer is treated as a legacy internal stock build. Assign a customer first, or use a Production Order for internal replenishment.',
        );
    }
    if (!order.sourceLocationId) {
        throw new BusinessRuleError(
            'Source location is required before confirming. Please edit the order and select a warehouse.',
        );
    }

    // ── Price gate: reject zero-price items before confirm (unless marked as free item) ──
    const zeroPriceItems = order.items.filter(
        (item) => Number(item.unitPrice) <= 0 && !item.isFreeItem,
    );
    if (zeroPriceItems.length > 0) {
        const names = zeroPriceItems
            .map((item) => item.productVariant?.name ?? item.productVariantId)
            .join(', ');
        throw new BusinessRuleError(
            `Lengkapi harga semua item sebelum konfirmasi order. Item dengan harga 0: ${names}`,
            { zeroPriceItems: zeroPriceItems.map((i) => i.id) },
        );
    }

    if (order.customerId && order.orderType !== SalesOrderType.MAKE_TO_ORDER) {
        await checkCreditLimit(
            order.customerId,
            Number(order.totalAmount || 0),
        );
    }

    // ── Default status by order type ──────────────────────────────
    // MTS: CONFIRMED (upgraded to IN_PRODUCTION only when WO is created)
    // MTO / Maklon: IN_PRODUCTION (production-led by design)
    let nextStatus =
        order.orderType === SalesOrderType.MAKE_TO_ORDER ||
        order.orderType === SalesOrderType.MAKLON_JASA
            ? SalesOrderStatus.IN_PRODUCTION
            : SalesOrderStatus.CONFIRMED;

    const shortages: ShortageEntry[] = [];
    // Dipisah setelah cek stok: yang bisa diproduksi → WO / Papan Permintaan FG;
    // bahan baku & affal → cukup sinyal "jual sesuai stok yang tersedia".
    let producibleShortages: ShortageEntry[] = [];
    let sellToStockShortages: ShortageEntry[] = [];
    const warnings: ConfirmOrderWarning[] = [];
    // Track whether we had creatable shortages (for MTS status upgrade)
    let hadCreatableShortage = false;

    // Build name map from order items for friendly warning messages
    const variantNameMap = new Map(
        order.items.map((item) => [
            item.productVariantId,
            item.productVariant.name,
        ]),
    );

    await salesTransactionClient().$transaction(async (tx) => {
        if (order.sourceLocationId) {
            const variantIds = order.items.map((item) => item.productVariantId);

            // Bulk fetch inventory for all items
            const inventories = await tx.inventory.findMany({
                where: {
                    locationId: order.sourceLocationId,
                    productVariantId: { in: variantIds },
                },
            });
            const inventoryMap = new Map(
                inventories.map((inv) => [
                    inv.productVariantId,
                    inv.quantity.toNumber(),
                ]),
            );

            // Bulk fetch active reservations for all items
            const activeReservations = await tx.stockReservation.groupBy({
                by: ['productVariantId'],
                where: {
                    locationId: order.sourceLocationId,
                    productVariantId: { in: variantIds },
                    status: ReservationStatus.ACTIVE,
                },
                _sum: { quantity: true },
            });
            const reservationMap = new Map(
                activeReservations.map((res) => [
                    res.productVariantId,
                    res._sum.quantity?.toNumber() || 0,
                ]),
            );

            for (const item of order.items) {
                if (
                    item.productVariant.product.productType ===
                    ProductType.SERVICE
                ) {
                    // SERVICE items (Maklon Jasa) don't have physical inventory or standard BOMs.
                    // WOs for Maklon must be created manually in the Production module.
                    continue;
                }

                let activeReservationAmount = 0;
                let shortageAmount = item.quantity.toNumber();

                const currentQty = inventoryMap.get(item.productVariantId) || 0;
                const reservedQty =
                    reservationMap.get(item.productVariantId) || 0;
                const available = currentQty - reservedQty;
                const demand = item.quantity.toNumber();

                if (available >= demand) {
                    activeReservationAmount = demand;
                    shortageAmount = 0;
                } else {
                    activeReservationAmount = Math.max(0, available);
                    shortageAmount = demand - activeReservationAmount;
                }

                if (
                    activeReservationAmount > 0 &&
                    isSalesStockReservationEnabled()
                ) {
                    await createStockReservation(
                        {
                            productVariantId: item.productVariantId,
                            locationId: order.sourceLocationId,
                            quantity: activeReservationAmount,
                            reservedFor: ReservationType.SALES_ORDER,
                            referenceId: order.id,
                            reservedUntil: new Date(
                                Date.now() + 7 * 24 * 60 * 60 * 1000,
                            ),
                        },
                        tx,
                    );
                }

                if (shortageAmount > 0) {
                    shortages.push({
                        productVariantId: item.productVariantId,
                        quantity: shortageAmount,
                        productType: item.productVariant.product.productType,
                    });
                }
            }
        }

        // ── Split producible vs sell-to-stock ───────────────────────
        producibleShortages = shortages.filter(
            (s) => !NON_PRODUCEABLE_TYPES.has(s.productType),
        );
        sellToStockShortages = shortages.filter((s) =>
            NON_PRODUCEABLE_TYPES.has(s.productType),
        );

        // Bahan baku / affal yang stoknya kurang: bukan permintaan produksi.
        if (sellToStockShortages.length > 0) {
            const names = sellToStockShortages.map(
                (s) =>
                    variantNameMap.get(s.productVariantId) ||
                    s.productVariantId,
            );
            warnings.push({
                code: 'SELL_TO_STOCK',
                productVariantIds: sellToStockShortages.map(
                    (s) => s.productVariantId,
                ),
                productNames: names,
                message: `Stok kurang, silahkan jual sesuai stok yang tersedia saja: ${names.join(', ')}.`,
            });
        }

        // ── Soft BOM check: split creatable vs missing ──────────────
        if (producibleShortages.length > 0) {
            const shortageVariantIds = producibleShortages.map(
                (s) => s.productVariantId,
            );

            const boms = await tx.bom.findMany({
                where: {
                    productVariantId: { in: shortageVariantIds },
                    isDefault: true,
                    isActive: true,
                },
                select: { productVariantId: true },
            });
            const bomVariantIds = new Set(boms.map((b) => b.productVariantId));

            const missingBomVariantIds = shortageVariantIds.filter(
                (vid) => !bomVariantIds.has(vid),
            );

            // Missing BOM → warning (not throw)
            if (missingBomVariantIds.length > 0) {
                const variants = await tx.productVariant.findMany({
                    where: { id: { in: missingBomVariantIds } },
                    select: { id: true, name: true },
                });
                const names = variants.map((v) => v.name);
                warnings.push({
                    code: 'MISSING_DEFAULT_BOM',
                    productVariantIds: missingBomVariantIds,
                    productNames: names,
                    message: `Order dikonfirmasi. Perintah produksi tidak dibuat otomatis karena BOM default belum ada untuk: ${names.join(', ')}. Tim produksi/PPIC perlu membuat BOM lalu buat WO manual.`,
                });
            }

            // Creatable shortages (have BOM) → will auto-create WO
            const creatableVariantIds = shortageVariantIds.filter((vid) =>
                bomVariantIds.has(vid),
            );
            hadCreatableShortage = creatableVariantIds.length > 0;

            // Upgrade to IN_PRODUCTION when there are creatable shortages
            // (MTS default is CONFIRMED; MTO/Maklon already IN_PRODUCTION)
            if (hadCreatableShortage) {
                nextStatus = SalesOrderStatus.IN_PRODUCTION;
            } else if (order.orderType === SalesOrderType.MAKE_TO_STOCK) {
                // MTS + only missing-BOM shortages → stay CONFIRMED
                nextStatus = SalesOrderStatus.CONFIRMED;
            }
        }

        await tx.salesOrder.update({
            where: { id },
            data: { status: nextStatus, priceStatus: 'FINAL' },
        });

        const warningSummary =
            warnings.length > 0
                ? `. Warnings: ${warnings.map((w) => w.code).join(', ')}`
                : '';
        await logActivity({
            userId,
            action: 'SALES_ORDER_CONFIRMED',
            entityType: 'SalesOrder',
            entityId: id,
            details: `Sales Order ${order.orderNumber} confirmed. Status: ${nextStatus}. Shortages: ${shortages.length}${warningSummary}`,
            tx,
        });
    });

    // ── Auto-create WO only for creatable (BOM-present) shortages ──
    let productionOrdersCreated = 0;

    // Feature flag: auto-create WO on SO confirm.
    // Default: false (shortages go to FG demand board instead).
    const autoCreateWo = process.env.AUTO_CREATE_WO_ON_SO_CONFIRM === 'true';

    // Gate: only attempt WO creation if tenant has PRODUCTION module.
    // Tenant distributor (SALES without PRODUCTION) should not call
    // ProductionService.createOrderFromSales.
    const hasProduction = await hasTenantModule('PRODUCTION');

    if (autoCreateWo && hasProduction && producibleShortages.length > 0) {
        const shortageVariantIds = producibleShortages.map(
            (s) => s.productVariantId,
        );

        // Re-query which variants have BOM (could have been created between tx and now)
        const bomsNow = await prisma.bom.findMany({
            where: {
                productVariantId: { in: shortageVariantIds },
                isDefault: true,
                isActive: true,
            },
            select: { productVariantId: true },
        });
        const bomNowIds = new Set(bomsNow.map((b) => b.productVariantId));

        // Only attempt WO creation for shortages that currently have a BOM
        const creatableShortages = producibleShortages.filter((s) =>
            bomNowIds.has(s.productVariantId),
        );

        if (creatableShortages.length > 0) {
            try {
                const results = await Promise.allSettled(
                    creatableShortages.map((shortage) =>
                        ProductionService.createOrderFromSales(
                            order.id,
                            shortage.productVariantId,
                            shortage.quantity,
                        ),
                    ),
                );

                results.forEach((res, idx) => {
                    if (res.status === 'fulfilled') {
                        productionOrdersCreated++;
                    } else {
                        const variantId =
                            creatableShortages[idx].productVariantId;
                        const name = variantNameMap.get(variantId) || variantId;
                        logger.error(
                            `Failed to auto-create WO for item ${variantId}`,
                            { error: res.reason, module: 'SalesOrderService' },
                        );
                        warnings.push({
                            code: 'WO_CREATE_FAILED',
                            productVariantIds: [variantId],
                            productNames: [name],
                            message: `Gagal membuat perintah produksi otomatis untuk: ${name}.`,
                        });
                    }
                });
            } catch (error) {
                logger.error('Unexpected error in WO auto-creation', {
                    error,
                    orderId: id,
                    module: 'SalesOrderService',
                });
                const names = creatableShortages.map(
                    (s) =>
                        variantNameMap.get(s.productVariantId) ||
                        s.productVariantId,
                );
                warnings.push({
                    code: 'WO_CREATE_FAILED',
                    productVariantIds: creatableShortages.map(
                        (s) => s.productVariantId,
                    ),
                    productNames: names,
                    message: `Gagal membuat perintah produksi otomatis secara tak terduga untuk: ${names.join(', ')}.`,
                });
            }
        }

        // MTS post-adjust: if no WO was actually created, downgrade back to CONFIRMED
        if (
            order.orderType === SalesOrderType.MAKE_TO_STOCK &&
            productionOrdersCreated === 0 &&
            nextStatus === SalesOrderStatus.IN_PRODUCTION
        ) {
            await prisma.salesOrder.update({
                where: { id },
                data: { status: SalesOrderStatus.CONFIRMED },
            });
            nextStatus = SalesOrderStatus.CONFIRMED;

            // Append activity log noting the status adjustment
            await logActivity({
                userId,
                action: 'SALES_ORDER_CONFIRMED',
                entityType: 'SalesOrder',
                entityId: id,
                details: `Status adjusted to CONFIRMED: no production orders created (all auto-WO failed or skipped).`,
            });
        }
    }

    // When auto-WO is disabled, inform that shortages are on the FG demand board
    if (!autoCreateWo && producibleShortages.length > 0) {
        warnings.push({
            code: 'FG_DEMAND_QUEUED',
            productVariantIds: producibleShortages.map(
                (s) => s.productVariantId,
            ),
            productNames: producibleShortages.map(
                (s) =>
                    variantNameMap.get(s.productVariantId) ||
                    s.productVariantId,
            ),
            message: `Kekurangan stok masuk antrian produksi (Permintaan Barang Jadi). Buka Production → Permintaan Barang Jadi untuk membuat SPK.${
                order.expectedDate
                    ? ''
                    : ' Isi tanggal jatuh tempo SO agar prioritas produksinya bisa dihitung.'
            }`,
        });
    }

    return {
        orderId: id,
        status: nextStatus,
        shortageCount: shortages.length,
        productionOrdersCreated,
        warnings,
    };
}

// ── Pembatalan SO ─────────────────────────────────────────────────────
// Semua pemeriksaan dijalankan di dalam transaksi setelah baris terkunci,
// dengan urutan kunci SO → Surat Jalan → Invoice.

function assertStatusCancellable(order: {
    id: string;
    status: SalesOrderStatus;
}) {
    const { id } = order;
    if (order.status === SalesOrderStatus.CANCELLED) {
        throw new BusinessRuleError(
            'Sales Order ini sudah dibatalkan.',
            { status: order.status, orderId: id },
            'INVALID_ORDER_STATUS',
        );
    }
    if (
        order.status === SalesOrderStatus.SHIPPED ||
        order.status === SalesOrderStatus.DELIVERED
    ) {
        throw new BusinessRuleError(
            'Cannot cancel orders that have been shipped or delivered.',
            { status: order.status, orderId: id },
            'INVALID_ORDER_STATUS',
        );
    }
}

async function assertNoStockMoved(tx: Prisma.TransactionClient, id: string) {
    // Block cancel if material issues have been issued (physical stock already moved)
    const issuedMaterialIssues = await tx.materialIssue.count({
        where: {
            productionOrder: { salesOrderId: id },
            status: 'ISSUED',
        },
    });
    if (issuedMaterialIssues > 0) {
        throw new BusinessRuleError(
            'Cannot cancel order: material issues have already been issued to production. Void the material issues first.',
            { orderId: id, issuedCount: issuedMaterialIssues },
            'MATERIAL_ISSUES_EXIST',
        );
    }

    // Block cancel if a delivery still has live (un-reversed) committed stock.
    // Checked via DeliveryOrder.stockCommittedAt rather than StockMovement
    // existence: reverseDeliveryShipment() reverses the OUT movement with an
    // offsetting IN (VOID:) rather than deleting it, so counting OUT
    // StockMovement rows would still see the original movement and block
    // cancel forever even after a successful reverse. stockCommittedAt is the
    // canonical "did this DO's stock actually move and stay moved" marker —
    // reverseDeliveryShipment nulls it out on reversal.
    const uncommittedReversalCount = await tx.deliveryOrder.count({
        where: {
            salesOrderId: id,
            stockCommittedAt: { not: null },
        },
    });
    if (uncommittedReversalCount > 0) {
        throw new BusinessRuleError(
            'Cannot cancel order: delivery stock movements already exist. Reverse deliveries first.',
            { orderId: id, deliveryOrderCount: uncommittedReversalCount },
            'DELIVERY_MOVEMENTS_EXIST',
        );
    }
}

/** Mengunci SJ milik SO; hasilnya id SJ PENDING yang ikut dibatalkan. */
async function lockPendingDeliveries(
    tx: Prisma.TransactionClient,
    salesOrderId: string,
): Promise<string[]> {
    await tx.$queryRaw`SELECT id FROM "DeliveryOrder" WHERE "salesOrderId" = ${salesOrderId} ORDER BY id FOR UPDATE`;
    const openDeliveries = await tx.deliveryOrder.findMany({
        where: { salesOrderId, status: { in: ['PENDING', 'LOADING'] } },
        select: { id: true, orderNumber: true, status: true },
    });
    const loading = openDeliveries.find((d) => d.status === 'LOADING');
    if (loading) {
        throw new BusinessRuleError(
            `Surat Jalan ${loading.orderNumber} sedang dimuat. Selesaikan atau batalkan Surat Jalan itu dulu.`,
            { orderId: salesOrderId, deliveryOrderId: loading.id },
            'DELIVERY_LOADING',
        );
    }
    return openDeliveries.map((d) => d.id);
}

/** Mengunci invoice aktif; yang dibayar, berkredit retur, atau masuk setoran ditolak. */
async function lockCancellableInvoices(
    tx: Prisma.TransactionClient,
    salesOrderId: string,
) {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "salesOrderId" = ${salesOrderId} ORDER BY id FOR UPDATE`;
    const invoices = await tx.invoice.findMany({
        where: { salesOrderId, status: { not: InvoiceStatus.CANCELLED } },
        select: {
            id: true,
            invoiceNumber: true,
            paidAmount: true,
            creditedAmount: true,
            remittanceItems: {
                where: { remittance: { status: { not: 'REJECTED' } } },
                select: { remittance: { select: { remittanceNumber: true } } },
                take: 1,
            },
        },
    });
    for (const invoice of invoices) {
        const details = { orderId: salesOrderId, invoiceId: invoice.id };
        if (Number(invoice.paidAmount) > 0) {
            throw new BusinessRuleError(
                `Invoice ${invoice.invoiceNumber} sudah ada pembayaran. Koreksi pembayarannya di Finance sebelum membatalkan SO.`,
                details,
                'INVOICE_ALREADY_PAID',
            );
        }
        if (Number(invoice.creditedAmount) > 0) {
            throw new BusinessRuleError(
                `Invoice ${invoice.invoiceNumber} memiliki kredit retur. SO tidak bisa dibatalkan.`,
                details,
                'INVOICE_HAS_RETURN_CREDIT',
            );
        }
        const [remittanceItem] = invoice.remittanceItems;
        if (remittanceItem) {
            throw new BusinessRuleError(
                `Invoice ${invoice.invoiceNumber} sudah masuk setoran ${remittanceItem.remittance.remittanceNumber}. Selesaikan atau tolak setoran itu dulu.`,
                details,
                'INVOICE_IN_REMITTANCE',
            );
        }
    }
    return invoices;
}

/** Melepas reservasi stok dan stop jadwal yang masih PLANNED milik SO. */
async function releaseOrderPlans(
    tx: Prisma.TransactionClient,
    salesOrderId: string,
) {
    await tx.stockReservation.updateMany({
        where: {
            referenceId: salesOrderId,
            reservedFor: ReservationType.SALES_ORDER,
            status: ReservationStatus.ACTIVE,
        },
        data: { status: ReservationStatus.CANCELLED },
    });

    // Cascade: cancel PLANNED stops that reference this SO (delivery schedule)
    await tx.deliveryScheduleOrder.updateMany({
        where: { salesOrderId, status: 'PLANNED' },
        data: { status: 'CANCELLED' },
    });
}

async function cancelPendingDeliveries(
    tx: Prisma.TransactionClient,
    deliveryOrderIds: string[],
) {
    if (deliveryOrderIds.length === 0) return;
    await tx.deliveryOrder.updateMany({
        where: { id: { in: deliveryOrderIds }, status: 'PENDING' },
        data: { status: 'CANCELLED' },
    });
    await tx.deliveryScheduleOrder.updateMany({
        where: {
            deliveryOrderId: { in: deliveryOrderIds },
            status: { not: 'CANCELLED' },
        },
        data: { status: 'CANCELLED' },
    });
}

export async function cancelOrder(id: string, userId: string) {
    await salesTransactionClient().$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${id} FOR UPDATE`;
            const order = await tx.salesOrder.findUnique({ where: { id } });
            if (!order) throw new NotFoundError('Sales Order', id);

            assertStatusCancellable(order);
            await assertNoStockMoved(tx, id);
            const deliveryOrderIds = await lockPendingDeliveries(tx, id);
            const invoices = await lockCancellableInvoices(tx, id);

            await releaseOrderPlans(tx, id);
            await cancelPendingDeliveries(tx, deliveryOrderIds);

            for (const invoice of invoices) {
                await updateInvoiceStatus(
                    { id: invoice.id, status: 'CANCELLED' },
                    userId,
                    tx,
                );
            }

            await tx.salesOrder.update({
                where: { id },
                data: { status: SalesOrderStatus.CANCELLED },
            });

            await logActivity({
                userId,
                action: 'SALES_ORDER_CANCELLED',
                entityType: 'SalesOrder',
                entityId: id,
                details: `Sales Order ${order.orderNumber} cancelled (ikut dibatalkan: ${invoices.length} invoice, ${deliveryOrderIds.length} surat jalan)`,
                fromStatus: order.status,
                toStatus: SalesOrderStatus.CANCELLED,
                tx,
            });
        },
        { timeout: 30_000, maxWait: 10_000 },
    );
}

export async function deleteOrder(id: string) {
    const order = await prisma.salesOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundError('Sales Order', id);
    if (order.status !== SalesOrderStatus.DRAFT)
        throw new BusinessRuleError(
            'Only draft orders can be deleted.',
            { status: order.status, orderId: id },
            'INVALID_ORDER_STATUS',
        );

    await prisma.salesOrder.delete({ where: { id } });
}
