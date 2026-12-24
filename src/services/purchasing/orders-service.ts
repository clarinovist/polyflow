import { prisma, getTenantDbFromContext } from '@/lib/core/prisma';
import { logActivity } from '@/lib/tools/audit';
import { PurchaseOrderStatus, Prisma } from '@prisma/client';
import {
    CreatePurchaseOrderValues,
    UpdatePurchaseOrderValues,
} from '@/lib/schemas/purchasing';
import { calculatePpn, type PpnMode } from '@/lib/utils/ppn';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logger } from '@/lib/config/logger';
import { PURCHASE_ORDERS_LIST_ROUTE } from '@/lib/constants/performance';
import {
    clampPurchasingPage,
    createPurchasingPage,
    normalizePurchasingPagination,
    type PurchasingPage,
    type PurchasingPaginationInput,
    type PurchasingSortDirection,
} from '@/lib/purchasing/paged-list';

export async function createOrder(
    data: CreatePurchaseOrderValues,
    userId: string,
) {
    const year = new Date().getFullYear();
    const prefix = `PO-${year}-`;

    const lastOrder = await prisma.purchaseOrder.findFirst({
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

    let totalAmount = 0;
    let totalDiscount = 0;
    let totalTax = 0;

    const itemsWithTotals = data.items.map((item) => {
        const rawSubtotal = item.quantity * item.unitPrice;
        const discountAmount =
            rawSubtotal * ((item.discountPercent || 0) / 100);
        const subtotalAfterDiscount = rawSubtotal - discountAmount;
        const ppnMode = (item.ppnMode || 'EXCLUDE') as PpnMode;
        const ppnResult = calculatePpn(
            subtotalAfterDiscount,
            item.taxPercent || 0,
            ppnMode,
        );

        totalDiscount += discountAmount;
        totalTax += ppnResult.taxAmount;
        totalAmount += ppnResult.total;

        return {
            productVariantId: item.productVariantId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discountPercent: item.discountPercent || 0,
            taxPercent: item.taxPercent || 0,
            taxAmount: ppnResult.taxAmount,
            subtotal: ppnResult.total,
            dppOtherAmount: item.dppOtherAmount || null,
            ppnMode: ppnMode,
        };
    });

    const shippingCost = data.shippingCost || 0;
    const finalTotal = totalAmount + shippingCost;

    return await prisma.purchaseOrder.create({
        data: {
            orderNumber,
            supplierId: data.supplierId,
            orderDate: data.orderDate,
            expectedDate: data.expectedDate,
            deliveryAddress: data.deliveryAddress || null,
            notes: data.notes,
            totalAmount: finalTotal,
            discountAmount: totalDiscount,
            taxAmount: totalTax,
            shippingCost: shippingCost > 0 ? shippingCost : null,
            status: PurchaseOrderStatus.DRAFT,
            createdById: userId,
            items: {
                create: itemsWithTotals,
            },
        },
        include: { items: true, supplier: true },
    });
}

export function calculatePurchaseOrderTotals(
    items: UpdatePurchaseOrderValues['items'],
    shipping?: number | null,
) {
    let totalAmount = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    const itemsWithTotals = items.map((item) => {
        const rawSubtotal = item.quantity * item.unitPrice;
        const discountAmount = rawSubtotal * ((item.discountPercent || 0) / 100);
        const subtotalAfterDiscount = rawSubtotal - discountAmount;
        const ppnMode = (item.ppnMode || 'EXCLUDE') as PpnMode;
        const ppnResult = calculatePpn(subtotalAfterDiscount, item.taxPercent || 0, ppnMode);
        totalDiscount += discountAmount;
        totalTax += ppnResult.taxAmount;
        totalAmount += ppnResult.total;
        return {
            productVariantId: item.productVariantId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discountPercent: item.discountPercent || 0,
            taxPercent: item.taxPercent || 0,
            taxAmount: ppnResult.taxAmount,
            subtotal: ppnResult.total,
            dppOtherAmount: item.dppOtherAmount || null,
            ppnMode,
        };
    });
    const shippingCost = shipping || 0;
    return { itemsWithTotals, totalDiscount, totalTax, shippingCost, finalTotal: totalAmount + shippingCost };
}

type ExistingOrderItem = Prisma.PurchaseOrderItemGetPayload<object>;
type SubmittedOrderItem = UpdatePurchaseOrderValues['items'][number];

/**
 * Pasangkan baris kiriman dengan item lama: per id dulu, lalu baris tanpa id ke
 * item belum terpasang dengan produk sama (indeks yang sama didahulukan).
 */
function matchOrderItems(
    existingItems: ExistingOrderItem[],
    submittedItems: SubmittedOrderItem[],
): Array<ExistingOrderItem | undefined> {
    const byId = new Map(existingItems.map((item) => [item.id, item]));
    const used = new Set<string>();
    const claim = (item: ExistingOrderItem | undefined) => {
        if (!item || used.has(item.id)) return undefined;
        used.add(item.id);
        return item;
    };

    const matchedById = submittedItems.map((item) =>
        claim(item.id ? byId.get(item.id) : undefined),
    );

    return submittedItems.map((submitted, index) => {
        if (matchedById[index]) return matchedById[index];
        const fits = (item: ExistingOrderItem | undefined) =>
            Boolean(
                item &&
                    !used.has(item.id) &&
                    item.productVariantId === submitted.productVariantId,
            );
        return claim(
            fits(existingItems[index])
                ? existingItems[index]
                : existingItems.find(fits),
        );
    });
}

/** Item yang sudah diterima tidak boleh hilang atau berganti produk. */
function assertReceivedItemsKept(
    existingItems: ExistingOrderItem[],
    submittedItems: SubmittedOrderItem[],
    matches: Array<ExistingOrderItem | undefined>,
): void {
    for (const item of existingItems) {
        if (Number(item.receivedQty) === 0) continue;
        const index = matches.findIndex((match) => match?.id === item.id);
        if (submittedItems[index]?.productVariantId === item.productVariantId) {
            continue;
        }
        throw new BusinessRuleError(
            'Item yang sudah diterima tidak boleh dihapus atau diganti produknya.',
            {
                purchaseOrderItemId: item.id,
                productVariantId: item.productVariantId,
                receivedQty: Number(item.receivedQty),
            },
            'PURCHASE_ITEM_RECEIVED',
        );
    }
}

function assertOrderItemEditable(
    submittedItem: SubmittedOrderItem,
    existingItem: ExistingOrderItem,
    order: {
        orderId: string;
        status: PurchaseOrderStatus;
        hasInvoices: boolean;
    },
): void {
    const receivedQty = Number(existingItem.receivedQty);

    // If item has been received, quantity cannot be reduced below receivedQty
    if (receivedQty > 0 && submittedItem.quantity < receivedQty) {
        throw new BusinessRuleError(
            `Qty cannot be less than ${receivedQty} (already received).`,
            {
                productVariantId: existingItem.productVariantId,
                receivedQty,
                submittedQty: submittedItem.quantity,
            },
        );
    }

    // If item has been received and PO is SENT, quantity cannot change at all
    if (
        receivedQty > 0 &&
        order.status === 'SENT' &&
        submittedItem.quantity !== Number(existingItem.quantity)
    ) {
        throw new BusinessRuleError(
            'Qty for received items cannot be changed when PO status is SENT.',
            {
                productVariantId: existingItem.productVariantId,
                orderId: order.orderId,
            },
        );
    }

    // If invoices exist, unit price cannot change (would mismatch invoice)
    if (
        order.hasInvoices &&
        submittedItem.unitPrice !== Number(existingItem.unitPrice)
    ) {
        throw new BusinessRuleError(
            'Unit price cannot be changed because invoices already exist for this order.',
            { orderId: order.orderId },
        );
    }
}

/**
 * Hapus item lama yang tidak terpasang (sudah dipastikan belum diterima),
 * update yang terpasang, dan kembalikan item baru untuk dibuat.
 */
async function applyOrderItemChanges(
    tx: Prisma.TransactionClient,
    existingItems: ExistingOrderItem[],
    itemsWithTotals: ReturnType<
        typeof calculatePurchaseOrderTotals
    >['itemsWithTotals'],
    matches: Array<ExistingOrderItem | undefined>,
) {
    const keptIds = new Set(matches.map((match) => match?.id));
    const removedIds = existingItems
        .filter((item) => !keptIds.has(item.id))
        .map((item) => item.id);

    if (removedIds.length > 0) {
        await tx.purchaseOrderItem.deleteMany({
            where: { id: { in: removedIds } },
        });
    }

    for (const [index, item] of itemsWithTotals.entries()) {
        const existingItem = matches[index];
        if (!existingItem) continue;
        await tx.purchaseOrderItem.update({
            where: { id: existingItem.id },
            data: item,
        });
    }

    return itemsWithTotals
        .filter((_, index) => !matches[index])
        .map((item) => ({ ...item, receivedQty: 0 }));
}

export async function updateOrder(data: UpdatePurchaseOrderValues) {
    return (getTenantDbFromContext() ?? prisma).$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${data.id} FOR UPDATE`;
            // Read after locking so an in-flight close cannot be overwritten by a stale edit.
            const currentOrder = await tx.purchaseOrder.findUnique({
                where: { id: data.id },
                include: {
                    items: true,
                    invoices: { select: { id: true, status: true } },
                },
            });

            if (!currentOrder)
                throw new NotFoundError('Purchase Order', data.id);

            const status = currentOrder.status;

            // === STATUS-BASED VALIDATION ===

            // DRAFT: can edit everything freely
            // SENT: can edit prices/notes/shipping, but NOT quantities for invoiced items
            // PARTIAL_RECEIVED: stricter — received items are locked
            // Terminal orders cannot be edited.
            if (
                status === 'RECEIVED' ||
                status === 'CANCELLED' ||
                status === 'CLOSED'
            ) {
                throw new BusinessRuleError(
                    `Cannot edit Purchase Order with status ${status}.`,
                    { status, orderId: data.id },
                    'INVALID_ORDER_STATUS',
                );
            }

            const hasInvoices = currentOrder.invoices.length > 0;
            const matches = matchOrderItems(currentOrder.items, data.items);

            assertReceivedItemsKept(currentOrder.items, data.items, matches);
            data.items.forEach((submittedItem, index) => {
                const existingItem = matches[index];
                if (!existingItem) return;
                assertOrderItemEditable(submittedItem, existingItem, {
                    orderId: data.id,
                    status,
                    hasInvoices,
                });
            });

            // === CALCULATE TOTALS ===
            const { itemsWithTotals, totalDiscount, totalTax, shippingCost, finalTotal } =
                calculatePurchaseOrderTotals(data.items, data.shippingCost);

            // === APPLY CHANGES ===
            // Item lama di-update di tempat (id tetap, receivedQty tidak disentuh).
            const newItems = await applyOrderItemChanges(
                tx,
                currentOrder.items,
                itemsWithTotals,
                matches,
            );

            return await tx.purchaseOrder.update({
                where: { id: data.id },
                data: {
                    supplierId: data.supplierId,
                    orderDate: data.orderDate,
                    expectedDate: data.expectedDate,
                    deliveryAddress: data.deliveryAddress || null,
                    notes: data.notes,
                    totalAmount: finalTotal,
                    discountAmount: totalDiscount,
                    taxAmount: totalTax,
                    shippingCost: shippingCost > 0 ? shippingCost : null,
                    items: {
                        create: newItems,
                    },
                },
                include: { items: true, supplier: true },
            });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
}

export async function updateOrderStatus(
    id: string,
    status: PurchaseOrderStatus,
    userId: string,
) {
    return (getTenantDbFromContext() ?? prisma).$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`;
            const existing = await tx.purchaseOrder.findUnique({
                where: { id },
                select: { id: true, status: true, orderNumber: true },
            });
            if (!existing) throw new NotFoundError('Purchase Order', id);
            if (
                existing.status === PurchaseOrderStatus.CLOSED ||
                status === PurchaseOrderStatus.CLOSED
            ) {
                throw new BusinessRuleError(
                    'PO Ditutup tidak dapat diubah; gunakan aksi Tutup PO untuk menutup sisa.',
                    undefined,
                    'INVALID_PO_STATUS',
                );
            }

            const order = await tx.purchaseOrder.update({
                where: { id },
                data: { status },
            });

            await logActivity({
                userId,
                action: 'UPDATE_STATUS_PURCHASE',
                entityType: 'PurchaseOrder',
                entityId: id,
                details: `Updated PO ${order.orderNumber} status to ${status}`,
                fromStatus: existing.status as unknown as string,
                toStatus: status as unknown as string,
                tx,
            });

            return order;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
}

export async function deleteOrder(id: string, userId: string) {
    const order = await prisma.purchaseOrder.findUnique({
        where: { id },
        include: { goodsReceipts: true, invoices: true },
    });

    if (!order) {
        throw new NotFoundError('Purchase Order', id);
    }

    if (order.status !== 'DRAFT' && order.status !== 'CANCELLED') {
        throw new BusinessRuleError(
            'Only DRAFT or CANCELLED orders can be deleted.',
            { status: order.status, orderId: id },
            'INVALID_ORDER_STATUS',
        );
    }

    if (order.goodsReceipts.length > 0) {
        throw new BusinessRuleError(
            'Cannot delete order with existing goods receipts.',
            { goodsReceiptCount: order.goodsReceipts.length, orderId: id },
        );
    }

    if (order.invoices.length > 0) {
        throw new BusinessRuleError(
            'Cannot delete order with existing invoices.',
            { invoiceCount: order.invoices.length, orderId: id },
        );
    }

    return await prisma.$transaction(async (tx) => {
        await tx.purchaseOrderItem.deleteMany({
            where: { purchaseOrderId: id },
        });

        await tx.purchaseOrder.delete({
            where: { id },
        });

        await logActivity({
            userId,
            action: 'DELETE_PURCHASE',
            entityType: 'PurchaseOrder',
            entityId: id,
            details: `Deleted PO ${order.orderNumber}`,
            tx,
        });

        return { success: true, orderNumber: order.orderNumber };
    });
}

const purchaseOrderListInclude = {
    supplier: true,
    _count: { select: { items: true } },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseOrderListItem = Prisma.PurchaseOrderGetPayload<{
    include: typeof purchaseOrderListInclude;
}>;

export const PURCHASE_ORDER_SORTS = [
    'orderDate',
    'supplier',
    'status',
    'totalAmount',
] as const;
export type PurchaseOrderSort = (typeof PURCHASE_ORDER_SORTS)[number];

export interface PurchaseOrderPageInput extends PurchasingPaginationInput {
    search?: string;
    supplierId?: string;
    status?: PurchaseOrderStatus | PurchaseOrderStatus[];
    startDate?: Date;
    endDate?: Date;
    sort?: PurchaseOrderSort;
    direction?: PurchasingSortDirection;
}

function getPurchaseOrderOrderBy(
    sort: PurchaseOrderSort = 'orderDate',
    direction: PurchasingSortDirection = 'desc',
): Prisma.PurchaseOrderOrderByWithRelationInput[] {
    const primary: Prisma.PurchaseOrderOrderByWithRelationInput =
        sort === 'supplier'
            ? { supplier: { name: direction } }
            : { [sort]: direction };

    return [primary, { id: direction }];
}

function buildPurchaseOrderWhere(
    filters: Omit<PurchaseOrderPageInput, 'page' | 'pageSize'> = {},
): Prisma.PurchaseOrderWhereInput {
    const search = filters.search?.trim();

    return {
        ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
        ...(filters.status
            ? {
                  status: Array.isArray(filters.status)
                      ? { in: filters.status }
                      : filters.status,
              }
            : {}),
        ...(filters.startDate || filters.endDate
            ? {
                  orderDate: {
                      ...(filters.startDate ? { gte: filters.startDate } : {}),
                      ...(filters.endDate ? { lte: filters.endDate } : {}),
                  },
              }
            : {}),
        ...(search
            ? {
                  OR: [
                      {
                          orderNumber: {
                              contains: search,
                              mode: Prisma.QueryMode.insensitive,
                          },
                      },
                      {
                          supplier: {
                              is: {
                                  name: {
                                      contains: search,
                                      mode: Prisma.QueryMode.insensitive,
                                  },
                              },
                          },
                      },
                  ],
              }
            : {}),
    };
}

function recordPurchaseOrderListMetric(queryStartedAt: number) {
    const durationMs = Math.round(performance.now() - queryStartedAt);
    prisma.performanceMetric
        .create({ data: { route: PURCHASE_ORDERS_LIST_ROUTE, durationMs } })
        .catch((error) =>
            logger.error('Failed to record performance metric', {
                module: 'purchasing',
                error,
            }),
        );
}

export async function getPurchaseOrders(filters?: {
    supplierId?: string;
    status?: PurchaseOrderStatus | PurchaseOrderStatus[];
}) {
    const where = buildPurchaseOrderWhere(filters);
    const queryStartedAt = performance.now();
    const orders = await prisma.purchaseOrder.findMany({
        where,
        include: purchaseOrderListInclude,
        orderBy: { createdAt: 'desc' },
    });

    recordPurchaseOrderListMetric(queryStartedAt);
    return orders;
}

export async function getPurchaseOrdersPage(
    filters: PurchaseOrderPageInput = {},
): Promise<PurchasingPage<PurchaseOrderListItem>> {
    const pagination = normalizePurchasingPagination(filters);
    const where = buildPurchaseOrderWhere(filters);
    const queryStartedAt = performance.now();
    const totalCount = await prisma.purchaseOrder.count({ where });
    const page = clampPurchasingPage(
        pagination.page,
        totalCount,
        pagination.pageSize,
    );
    const items = await prisma.purchaseOrder.findMany({
        where,
        include: purchaseOrderListInclude,
        orderBy: getPurchaseOrderOrderBy(filters.sort, filters.direction),
        skip: (page - 1) * pagination.pageSize,
        take: pagination.pageSize,
    });

    recordPurchaseOrderListMetric(queryStartedAt);
    return createPurchasingPage(items, totalCount, page, pagination.pageSize);
}

export async function getPurchaseOrderById(id: string) {
    return await prisma.purchaseOrder.findUnique({
        where: { id },
        include: {
            supplier: true,
            items: {
                include: {
                    productVariant: {
                        select: {
                            id: true,
                            name: true,
                            skuCode: true,
                            primaryUnit: true,
                            standardCost: true,
                        },
                    },
                },
            },
            goodsReceipts: {
                include: {
                    createdBy: { select: { name: true } },
                    location: { select: { name: true } },
                },
            },
            invoices: true,
            createdBy: { select: { name: true } },
        },
    });
}
