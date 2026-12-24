import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    createOrder,
    calculatePurchaseOrderTotals,
    updateOrder,
    updateOrderStatus,
    deleteOrder,
    getPurchaseOrders,
    getPurchaseOrdersPage,
    getPurchaseOrderById,
} from '../orders-service';
import { prisma } from '@/lib/core/prisma';
import { PurchaseOrderStatus } from '@prisma/client';

// Mock Prisma
vi.mock('@/lib/core/prisma', () => ({
    getTenantDbFromContext: () => undefined,
    prisma: {
        $queryRaw: vi.fn().mockResolvedValue([]),
        purchaseOrder: {
            findFirst: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            findUnique: vi.fn(),
            delete: vi.fn(),
        },
        purchaseOrderItem: {
            deleteMany: vi.fn(),
            update: vi.fn(),
        },
        performanceMetric: {
            create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn(async (cb) => {
            return cb(prisma);
        })
    },
}));

// Mock Audit
vi.mock('@/lib/tools/audit', () => ({
    logActivity: vi.fn(),
}));

describe('OrdersService (Purchasing)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('shared PO totals', () => {
        it('keeps mixed PPN modes, discounts, shipping, and item fields unchanged', async () => {
            const items = [
                { productVariantId: 'synthetic-a', quantity: 2, unitPrice: 100, discountPercent: 10, taxPercent: 11, ppnMode: 'EXCLUDE' as const, dppOtherAmount: 0 },
                { productVariantId: 'synthetic-b', quantity: 1, unitPrice: 111, discountPercent: 0, taxPercent: 11, ppnMode: 'INCLUDE' as const, dppOtherAmount: null },
            ];
            const totals = calculatePurchaseOrderTotals(items, 20);
            expect(totals).toMatchObject({ finalTotal: 330.8, totalDiscount: 20, totalTax: 30.8, shippingCost: 20 });
            expect(totals.itemsWithTotals[0]).toMatchObject({ subtotal: 199.8, taxAmount: 19.8, dppOtherAmount: null });
            expect(totals.itemsWithTotals[1]).toMatchObject({ subtotal: 111, taxAmount: 11 });
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({ status: 'DRAFT', items: [], invoices: [] } as never);
            await updateOrder({ id: 'synthetic-po', supplierId: 'synthetic-supplier', orderDate: new Date(), items, shippingCost: 20, deliveryAddress: '', notes: 'Sintetis' });
            expect(prisma.purchaseOrder.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalAmount: totals.finalTotal, taxAmount: totals.totalTax, discountAmount: totals.totalDiscount, items: { create: totals.itemsWithTotals.map(item => ({ ...item, receivedQty: 0 })) } }) }));
        });
        it('preserves the existing prohibition on price edits when a bill exists', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({ status: 'SENT', items: [{ id: 'synthetic-item', quantity: 10, receivedQty: 0, unitPrice: 100 }], invoices: [{ id: 'bill' }] } as never);
            await expect(updateOrder({ id: 'synthetic-po', supplierId: 'synthetic-supplier', orderDate: new Date(), deliveryAddress: '', notes: 'Sintetis', shippingCost: 0, items: [{ id: 'synthetic-item', productVariantId: 'synthetic-a', quantity: 10, unitPrice: 120, discountPercent: 0, taxPercent: 0, dppOtherAmount: null, ppnMode: 'EXCLUDE' }] })).rejects.toThrow(/invoices already exist/);
            expect(prisma.purchaseOrder.update).not.toHaveBeenCalled();
        });
        it('preserves zero/default totals', () => {
            expect(calculatePurchaseOrderTotals([], null)).toEqual({ itemsWithTotals: [], finalTotal: 0, totalTax: 0, totalDiscount: 0, shippingCost: 0 });
        });
    });

    describe('createOrder', () => {
        it('should calculate total amount and generate correct PO number', async () => {
            // Mock last order for numbering
            const year = new Date().getFullYear();
            vi.mocked(prisma.purchaseOrder.findFirst).mockResolvedValue({
                orderNumber: `PO-${year}-0005`
            } as never);

            const mockCreatedOrder = { id: 'po-1', orderNumber: `PO-${year}-0006`, totalAmount: 500 };
             
            vi.mocked(prisma.purchaseOrder.create).mockResolvedValue(mockCreatedOrder as any);

            const input = {
                supplierId: 'sup-1',
                orderDate: new Date(),
                expectedDate: new Date(),
                deliveryAddress: null,
                notes: 'Test PO',
                shippingCost: 0,
                items: [
                    { productVariantId: 'pv-1', quantity: 10, unitPrice: 20, discountPercent: 0, taxPercent: 0, dppOtherAmount: null }, // 200
                    { productVariantId: 'pv-2', quantity: 5, unitPrice: 60, discountPercent: 0, taxPercent: 0, dppOtherAmount: null }   // 300 -> Total 500
                ]
            };

            const result = await createOrder(input as any, 'user-1');

            expect(result).toEqual(mockCreatedOrder);
            expect(prisma.purchaseOrder.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        orderNumber: `PO-${year}-0006`,
                        totalAmount: 500, // 200 + 300
                        status: PurchaseOrderStatus.DRAFT,
                        createdById: 'user-1'
                    })
                })
            );
        });
    });

    describe('updateOrderStatus', () => {
        it.each([
            ['CLOSED', 'SENT'], ['CLOSED', 'CANCELLED'], ['PARTIAL_RECEIVED', 'CLOSED'],
        ] as const)('rejects %s -> %s without a status write', async (from, to) => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({ id: 'po', status: from } as never);
            await expect(updateOrderStatus('po', to, 'actor')).rejects.toThrow();
            expect(prisma.$queryRaw).toHaveBeenCalled();
            expect(prisma.purchaseOrder.update).not.toHaveBeenCalled();
        });
        it('rejects editing CLOSED before item mutations', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({ id: 'po', status: 'CLOSED', items: [], invoices: [] } as never);
            await expect(updateOrder({ id: 'po', items: [] } as never)).rejects.toThrow();
            expect(prisma.purchaseOrderItem.deleteMany).not.toHaveBeenCalled();
            expect(prisma.purchaseOrder.update).not.toHaveBeenCalled();
        });
        it('should update status and log activity', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                orderNumber: 'PO-TEST',
                status: PurchaseOrderStatus.DRAFT,
            } as never);
            vi.mocked(prisma.purchaseOrder.update).mockResolvedValue({
                id: 'po-1',
                orderNumber: 'PO-TEST',
                status: PurchaseOrderStatus.SENT
            } as never);

            const result = await updateOrderStatus('po-1', PurchaseOrderStatus.SENT, 'user-1');

            expect(result.status).toBe(PurchaseOrderStatus.SENT);
            expect(prisma.purchaseOrder.update).toHaveBeenCalledWith({
                where: { id: 'po-1' },
                data: { status: PurchaseOrderStatus.SENT }
            });
            // Audit log check — includes fromStatus/toStatus
            const auditMock = await import('@/lib/tools/audit');
            expect(auditMock.logActivity).toHaveBeenCalledWith(
                expect.objectContaining({
                    fromStatus: PurchaseOrderStatus.DRAFT,
                    toStatus: PurchaseOrderStatus.SENT,
                })
            );
        });
    });

    describe('deleteOrder', () => {
        it('should throw error if order is not in DRAFT or CANCELLED status', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                status: PurchaseOrderStatus.SENT,
                goodsReceipts: [],
                invoices: []
            } as never);

            await expect(deleteOrder('po-1', 'user-1'))
                .rejects.toThrow(/Only DRAFT or CANCELLED orders can be deleted/);
        });

        it('should delete order and items if in DRAFT status', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                orderNumber: 'PO-TEST',
                status: PurchaseOrderStatus.DRAFT,
                goodsReceipts: [],
                invoices: []
            } as never);

            await deleteOrder('po-1', 'user-1');

            expect(prisma.$transaction).toHaveBeenCalled();
            expect(prisma.purchaseOrderItem.deleteMany).toHaveBeenCalledWith({
                where: { purchaseOrderId: 'po-1' }
            });
            expect(prisma.purchaseOrder.delete).toHaveBeenCalledWith({
                where: { id: 'po-1' }
            });
        });
    });

    describe('updateOrder', () => {
        it('should throw error if PO is RECEIVED or CANCELLED', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                status: PurchaseOrderStatus.RECEIVED,
                items: [],
                invoices: []
            } as never);

            await expect(updateOrder({ id: 'po-1', supplierId: 'sup-1', orderDate: new Date(), expectedDate: new Date(), notes: 'test', items: [] } as any))
                .rejects.toThrow(/Cannot edit Purchase Order with status RECEIVED/);
        });

        it('should throw error if attempting to edit unit price when invoices exist', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                status: PurchaseOrderStatus.SENT,
                items: [{ id: 'poi-1', productVariantId: 'pv-1', unitPrice: 100, receivedQty: 0, quantity: 10 }],
                invoices: [{ id: 'inv-1', status: 'UNPAID' }]
            } as never);

            const input = {
                id: 'po-1',
                supplierId: 'sup-1',
                orderDate: new Date(),
                expectedDate: new Date(),
                notes: 'test',
                items: [{ id: 'poi-1', productVariantId: 'pv-1', unitPrice: 150, quantity: 10 }]
            };

            await expect(updateOrder(input as any))
                .rejects.toThrow(/Unit price cannot be changed because invoices already exist/);
        });

        it('should update purchase order successfully in transaction', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                status: PurchaseOrderStatus.DRAFT,
                items: [{ id: 'poi-1', productVariantId: 'pv-1', unitPrice: 100, receivedQty: 0, quantity: 10 }],
                invoices: []
            } as never);

            const updatedMockOrder = { id: 'po-1', totalAmount: 1200 };
            vi.mocked(prisma.purchaseOrder.update).mockResolvedValue(updatedMockOrder as any);

            const input = {
                id: 'po-1',
                supplierId: 'sup-1',
                orderDate: new Date(),
                expectedDate: new Date(),
                notes: 'Updated PO',
                shippingCost: 50,
                items: [
                    { id: 'poi-1', productVariantId: 'pv-1', unitPrice: 100, quantity: 10, discountPercent: 0, taxPercent: 0 }
                ]
            };

            const result = await updateOrder(input as any);
            expect(result).toEqual(updatedMockOrder);
            expect(prisma.purchaseOrderItem.update).toHaveBeenCalledWith(
                expect.objectContaining({ where: { id: 'poi-1' } }),
            );
            expect(prisma.purchaseOrderItem.deleteMany).not.toHaveBeenCalled();
        });
    });

    describe('updateOrder mempertahankan id item', () => {
        const line = (over: Record<string, unknown>) => ({
            productVariantId: 'pv-1',
            quantity: 10,
            unitPrice: 100,
            discountPercent: 0,
            taxPercent: 0,
            ...over,
        });
        const existing = (id: string, over: Record<string, unknown> = {}) => ({
            id,
            productVariantId: 'pv-1',
            quantity: 10,
            unitPrice: 100,
            receivedQty: 0,
            ...over,
        });
        const arrange = (
            items: unknown[],
            invoices: unknown[] = [],
            status = 'PARTIAL_RECEIVED',
        ) =>
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
                id: 'po-1',
                status,
                items,
                invoices,
            } as never);
        const run = (items: unknown[]) =>
            updateOrder({
                id: 'po-1',
                supplierId: 'sup-1',
                orderDate: new Date(),
                shippingCost: 0,
                items,
            } as never);
        const updatedIds = () =>
            vi
                .mocked(prisma.purchaseOrderItem.update)
                .mock.calls.map(([args]) => args.where.id);
        const createdItems = () =>
            (
                vi.mocked(prisma.purchaseOrder.update).mock.calls[0][0].data as {
                    items: { create: unknown[] };
                }
            ).items.create;

        it('meng-update item yang sudah diterima di tempat tanpa menyentuh receivedQty', async () => {
            arrange([existing('a', { receivedQty: 4 })]);

            await run([line({ id: 'a', quantity: 12 })]);

            expect(updatedIds()).toEqual(['a']);
            const data = vi.mocked(prisma.purchaseOrderItem.update).mock.calls[0][0].data;
            expect(data).toMatchObject({ quantity: 12 });
            expect(data).not.toHaveProperty('receivedQty');
            expect(createdItems()).toEqual([]);
            expect(prisma.purchaseOrderItem.deleteMany).not.toHaveBeenCalled();
        });

        it('membuat item baru dan menghapus item lama yang belum diterima', async () => {
            arrange([existing('a', { receivedQty: 4 }), existing('b', { productVariantId: 'pv-2' })]);

            await run([line({ id: 'a' }), line({ productVariantId: 'pv-3' })]);

            expect(prisma.purchaseOrderItem.deleteMany).toHaveBeenCalledWith({
                where: { id: { in: ['b'] } },
            });
            expect(createdItems()).toEqual([
                expect.objectContaining({ productVariantId: 'pv-3', receivedQty: 0 }),
            ]);
        });

        it('mencocokkan baris tanpa id ke item lama per indeks untuk SKU berulang', async () => {
            arrange([
                existing('a', { receivedQty: 4 }),
                existing('b', { unitPrice: 200 }),
            ]);

            await run([line({}), line({ unitPrice: 200 })]);

            expect(updatedIds()).toEqual(['a', 'b']);
            expect(createdItems()).toEqual([]);
        });

        it('mendahulukan id sebelum mencocokkan baris tanpa id', async () => {
            arrange([existing('a'), existing('b', { receivedQty: 4 })]);

            await run([line({}), line({ id: 'a' })]);

            expect(updatedIds()).toEqual(['b', 'a']);
        });

        it('tetap menegakkan qty minimum pada item yang dicocokkan tanpa id', async () => {
            arrange([existing('a', { receivedQty: 6 })]);

            await expect(run([line({ quantity: 5 })])).rejects.toThrow(/already received/);
            expect(prisma.purchaseOrderItem.update).not.toHaveBeenCalled();
        });

        it('tetap mengunci harga pada item tanpa id bila sudah ada invoice', async () => {
            arrange([existing('a')], [{ id: 'inv-1' }]);

            await expect(run([line({ unitPrice: 120 })])).rejects.toThrow(/invoices already exist/);
        });

        it('menolak bila item yang sudah diterima dihapus', async () => {
            arrange([existing('a', { receivedQty: 4 }), existing('b', { productVariantId: 'pv-2' })]);

            await expect(run([line({ id: 'b', productVariantId: 'pv-2' })])).rejects.toMatchObject({
                code: 'PURCHASE_ITEM_RECEIVED',
            });
            expect(prisma.purchaseOrder.update).not.toHaveBeenCalled();
        });

        it('menolak bila produk item yang sudah diterima diganti', async () => {
            arrange([existing('a', { receivedQty: 4 })]);

            await expect(run([line({ id: 'a', productVariantId: 'pv-9' })])).rejects.toMatchObject({
                code: 'PURCHASE_ITEM_RECEIVED',
            });
            expect(prisma.purchaseOrderItem.update).not.toHaveBeenCalled();
        });
    });

    describe('getPurchaseOrders', () => {
        it('should fetch list of purchase orders with filters', async () => {
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([{ id: 'po-1' }] as any);

            const result = await getPurchaseOrders({ supplierId: 'sup-1', status: PurchaseOrderStatus.SENT });
            expect(result).toHaveLength(1);
            expect(prisma.purchaseOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { supplierId: 'sup-1', status: PurchaseOrderStatus.SENT }
            }));
        });

        it('records a performance metric sample without blocking the response', async () => {
            // Arrange
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([] as any);

            // Act
            await getPurchaseOrders();

            // Assert
            expect(prisma.performanceMetric.create).toHaveBeenCalledTimes(1);
            const call = vi.mocked(prisma.performanceMetric.create).mock
                .calls[0][0] as { data: { route: string; durationMs: number } };
            expect(call.data.route).toBe('purchase-orders-list');
            expect(call.data.durationMs).toBeGreaterThanOrEqual(0);
            expect(Number.isInteger(call.data.durationMs)).toBe(true);
        });

        it('does not fail the request when recording the metric sample rejects', async () => {
            // Arrange
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([] as any);
            vi.mocked(prisma.performanceMetric.create).mockRejectedValueOnce(
                new Error('db unreachable'),
            );

            // Act
            const result = await getPurchaseOrders();

            // Assert
            expect(result).toEqual([]);
        });
    });

    describe('getPurchaseOrdersPage', () => {
        it('applies search, status, and date filters identically before pagination', async () => {
            const startDate = new Date('2026-09-01T00:00:00.000Z');
            const endDate = new Date('2026-09-12T23:59:59.999Z');
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([
                { id: 'po-51' },
            ] as never);
            vi.mocked(prisma.purchaseOrder.count).mockResolvedValue(101);

            const result = await getPurchaseOrdersPage({
                search: '  PO-51  ',
                status: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.RECEIVED],
                startDate,
                endDate,
                page: 2,
                pageSize: 50,
                sort: 'supplier',
                direction: 'asc',
            });

            const expectedWhere = {
                status: {
                    in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.RECEIVED],
                },
                orderDate: { gte: startDate, lte: endDate },
                OR: [
                    { orderNumber: { contains: 'PO-51', mode: 'insensitive' } },
                    {
                        supplier: {
                            is: {
                                name: {
                                    contains: 'PO-51',
                                    mode: 'insensitive',
                                },
                            },
                        },
                    },
                ],
            };
            expect(prisma.purchaseOrder.count).toHaveBeenCalledWith({
                where: expectedWhere,
            });
            expect(prisma.purchaseOrder.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expectedWhere,
                    orderBy: [
                        { supplier: { name: 'asc' } },
                        { id: 'asc' },
                    ],
                    skip: 50,
                    take: 50,
                }),
            );
            expect(result).toEqual({
                items: [{ id: 'po-51' }],
                totalCount: 101,
                page: 2,
                pageSize: 50,
                totalPages: 3,
            });
        });

        it('clamps an out-of-range page and fetches the last valid page', async () => {
            vi.mocked(prisma.purchaseOrder.count).mockResolvedValue(51);
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([
                { id: 'po-51' },
            ] as never);

            const result = await getPurchaseOrdersPage({ page: 999, pageSize: 50 });

            expect(prisma.purchaseOrder.findMany).toHaveBeenCalledWith(
                expect.objectContaining({ skip: 50, take: 50 }),
            );
            expect(result).toMatchObject({ page: 2, totalPages: 2 });
        });

        it('clamps zero results to page one without an invalid negative offset', async () => {
            vi.mocked(prisma.purchaseOrder.count).mockResolvedValue(0);
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([]);

            const result = await getPurchaseOrdersPage({ page: 999 });

            expect(prisma.purchaseOrder.findMany).toHaveBeenCalledWith(
                expect.objectContaining({ skip: 0 }),
            );
            expect(result).toMatchObject({ page: 1, totalPages: 0 });
        });

        it('defaults to 50 rows and caps the page size at 100', async () => {
            vi.mocked(prisma.purchaseOrder.findMany).mockResolvedValue([]);
            vi.mocked(prisma.purchaseOrder.count).mockResolvedValue(0);

            const defaultPage = await getPurchaseOrdersPage();
            const cappedPage = await getPurchaseOrdersPage({
                page: -4,
                pageSize: 500,
            });

            expect(defaultPage).toMatchObject({ page: 1, pageSize: 50 });
            expect(cappedPage).toMatchObject({ page: 1, pageSize: 100 });
            expect(prisma.purchaseOrder.findMany).toHaveBeenLastCalledWith(
                expect.objectContaining({ skip: 0, take: 100 }),
            );
        });
    });

    describe('getPurchaseOrderById', () => {
        it('should fetch purchase order by ID with details', async () => {
            vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({ id: 'po-1', orderNumber: 'PO-001' } as any);

            const result = await getPurchaseOrderById('po-1');
            expect(result).toEqual({ id: 'po-1', orderNumber: 'PO-001' });
            expect(prisma.purchaseOrder.findUnique).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'po-1' }
            }));
        });
    });
});


