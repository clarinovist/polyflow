import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('@/services/finance/invoice-return-basis-capture', () => ({ refreshDraftInvoiceReturnBasis: vi.fn().mockResolvedValue('CAPTURED') }));
import { syncSalesOrderShippingFromDeliveries } from '../delivery-shipping-sync';
import { prisma } from '@/lib/core/prisma';
import { logActivity } from '@/lib/tools/audit';
import { snapshotFixture } from '@/lib/finance/__tests__/invoice-snapshot-fixture';
vi.mock('@/services/finance/invoice-snapshot-service', () => ({ buildInvoiceSnapshot: vi.fn(async () => snapshotFixture({ items: [], taxAmount: '0.00', discountAmount: '0.00', shippingAmount: '1420.00', commercialTotal: '1420.00' })) }));

vi.mock('@/lib/core/prisma', () => ({ getTenantDbFromContext: () => prisma,
  prisma: {
    salesOrder: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    salesOrderItem: { count: vi.fn() },
    deliveryOrder: {
      findMany: vi.fn(),
    },
    invoice: {
      findMany: vi.fn(), findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)),
  },
}));

vi.mock('@/lib/tools/audit', () => ({
  logActivity: vi.fn(),
}));

vi.mock('@/services/finance/auto-journal-service', () => ({ AutoJournalService: { handleSalesInvoiceCreated: vi.fn() } }));
import { AutoJournalService } from '@/services/finance/auto-journal-service';

describe('syncSalesOrderShippingFromDeliveries', () => {
  it('preserves new draft rounding and refreshes GL/audit in its transaction', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED', totalAmount: 1320, shippingCost: 0,
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([{ status: 'DRAFT', totalCharge: 100 }] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([{ id: 'new', status: 'DRAFT', roundingAmount: 180 }] as never);
    vi.mocked(prisma.invoice.findUniqueOrThrow).mockResolvedValue({ id: 'new', status: 'DRAFT', roundingAmount: 180 } as never);
    await syncSalesOrderShippingFromDeliveries('so-1');
    expect(prisma.invoice.update).toHaveBeenCalledWith({ where: { id: 'new' }, data: expect.objectContaining({ totalAmount: 1500, roundingAmount: 80, commercialSnapshot: expect.any(Object) }) });
    expect(AutoJournalService.handleSalesInvoiceCreated).toHaveBeenCalledWith('new', { tx: prisma, refreshDraft: true });
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ tx: prisma, entityId: 'new' }));
  });

  it('refuses a rounded draft that was approved during shipping sync', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED', totalAmount: 1320, shippingCost: 0,
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([]);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([{ id: 'new', status: 'DRAFT', roundingAmount: 180 }] as never);
    vi.mocked(prisma.invoice.findUniqueOrThrow).mockResolvedValue({ id: 'new', status: 'UNPAID' } as never);
    await expect(syncSalesOrderShippingFromDeliveries('so-1')).rejects.toThrow('sudah dikonfirmasi');
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns SO_CANCELLED when SO is cancelled', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CANCELLED',
      totalAmount: 1000000, shippingCost: 50000, orderNumber: 'SO-001',
    } as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.synced).toBe(false);
    expect(result.reason).toBe('SO_CANCELLED');
    expect(result.shippingCost).toBe(0);
  });

  it('sums billable delivery charges correctly', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1050000, shippingCost: 50000, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
      { status: 'SHIPPED', totalCharge: 50000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.synced).toBe(true);
    expect(result.reason).toBe('OK');
    expect(result.shippingCost).toBe(150000);
    expect(result.goodsSubtotal).toBe(1000000);
    expect(result.totalAmount).toBe(1150000);
    expect(result.billableDeliveryCount).toBe(2);
    expect(vi.mocked(prisma.salesOrder.update)).toHaveBeenCalledWith({
      where: { id: 'so-1' },
      data: { shippingCost: 150000, totalAmount: 1150000 },
    });
  });

  it('excludes CANCELLED deliveries from sum', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
      { status: 'CANCELLED', totalCharge: 50000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.shippingCost).toBe(100000);
    expect(result.billableDeliveryCount).toBe(1);
  });

  it('includes RETURNED deliveries in sum (policy A2)', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
      { status: 'RETURNED', totalCharge: 50000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.shippingCost).toBe(150000);
    expect(result.billableDeliveryCount).toBe(2);
  });

  it('returns INVOICE_LOCKED when invoice is UNPAID', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([
      { id: 'inv-1', status: 'UNPAID' },
    ] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.synced).toBe(false);
    expect(result.reason).toBe('INVOICE_LOCKED');
    expect(result.shippingCost).toBe(100000);
    expect(vi.mocked(prisma.salesOrder.update)).not.toHaveBeenCalled();
  });

  it('blocks on PARTIAL, PAID, OVERDUE invoices too', async () => {
    for (const status of ['PARTIAL', 'PAID', 'OVERDUE']) {
      vi.clearAllMocks();
      vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
        id: 'so-1', status: 'CONFIRMED',
        totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
      } as never);
      vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
        { status: 'DELIVERED', totalCharge: 100000 },
      ] as never);
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { id: 'inv-1', status },
      ] as never);

      const result = await syncSalesOrderShippingFromDeliveries('so-1');
      expect(result.synced).toBe(false);
      expect(result.reason).toBe('INVOICE_LOCKED');
    }
  });

  it('updates DRAFT invoices when syncing', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([
      { id: 'inv-draft', status: 'DRAFT' },
    ] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.synced).toBe(true);
    expect(result.invoiceUpdated).toBe(true);
    expect(vi.mocked(prisma.invoice.update)).toHaveBeenCalledWith({
      where: { id: 'inv-draft' },
      data: { totalAmount: 1100000 },
    });
  });

  it('skips deliveries with null totalCharge', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 100000 },
      { status: 'PENDING', totalCharge: null },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.shippingCost).toBe(100000);
  });

  it('sets shippingCost to null when sum is 0', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: 50000, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'CANCELLED', totalCharge: 50000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.shippingCost).toBe(0);
    expect(vi.mocked(prisma.salesOrder.update)).toHaveBeenCalledWith({
      where: { id: 'so-1' },
      data: { shippingCost: null, totalAmount: 950000 },
    });
  });

  it('calculates goodsSubtotal correctly when old shippingCost was non-zero', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1100000, shippingCost: 100000, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 200000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    const result = await syncSalesOrderShippingFromDeliveries('so-1');
    expect(result.goodsSubtotal).toBe(1000000);
    expect(result.totalAmount).toBe(1200000);
  });

  it('logs activity when userId is provided', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
      { status: 'DELIVERED', totalCharge: 50000 },
    ] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    await syncSalesOrderShippingFromDeliveries('so-1', { userId: 'user-1' });
    expect(vi.mocked(logActivity)).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'SYNC_SHIPPING_FROM_DELIVERIES',
        entityType: 'SalesOrder',
        entityId: 'so-1',
      }),
    );
  });

  it('skips log when userId is not provided', async () => {
    vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
      id: 'so-1', status: 'CONFIRMED',
      totalAmount: 1000000, shippingCost: null, orderNumber: 'SO-001',
    } as never);
    vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

    await syncSalesOrderShippingFromDeliveries('so-1');
    expect(vi.mocked(logActivity)).not.toHaveBeenCalled();
  });

  describe('pengiriman parsial', () => {
    beforeEach(() => {
      vi.mocked(prisma.salesOrder.findUniqueOrThrow).mockResolvedValue({
        id: 'so-1', status: 'READY_TO_SHIP',
        totalAmount: 1050000, shippingCost: 50000, orderNumber: 'SO-001',
      } as never);
      vi.mocked(prisma.salesOrderItem.count).mockResolvedValueOnce(1);
      vi.mocked(prisma.deliveryOrder.findMany).mockResolvedValue([
        { status: 'SHIPPED', totalCharge: 80000 },
      ] as never);
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { id: 'inv-draft', status: 'DRAFT' },
      ] as never);
    });

    it('mempertahankan nilai pesanan pada total SO', async () => {
      const result = await syncSalesOrderShippingFromDeliveries('so-1');

      expect(result.goodsBasis).toBe('DELIVERED');
      expect(prisma.salesOrder.update).toHaveBeenCalledWith({
        where: { id: 'so-1' },
        data: { shippingCost: 80000, totalAmount: 1080000 },
      });
    });

    it.each([['tanpa transaksi', false], ['di dalam transaksi', true]])(
      'tidak menimpa invoice DRAFT yang berbasis qty terkirim (%s)',
      async (_label, isInTx) => {
        const result = await syncSalesOrderShippingFromDeliveries(
          'so-1',
          isInTx ? { tx: prisma as never } : undefined,
        );

        expect(result.invoiceUpdated).toBe(false);
        expect(prisma.invoice.update).not.toHaveBeenCalled();
      },
    );
  });
});
