import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        journalLine: { findMany: vi.fn() },
        invoice: { findMany: vi.fn() },
        stockMovement: { findMany: vi.fn() },
        productVariant: { findMany: vi.fn() },
    },
}));
vi.mock('@/services/accounting/reports-service', () => ({
    getIncomeStatement: vi.fn(),
}));

import { prisma } from '@/lib/core/prisma';
import { getIncomeStatement } from '@/services/accounting/reports-service';
import { getProductMarginReport } from '../product-margin-service';

const snapshot = {
    version: 1,
    basis: 'DELIVERED',
    orderNumber: 'SO-1',
    customer: null,
    items: [{
        sourceItemId: 'soi-1', productVariantId: 'v1', name: 'Varian 1', skuCode: 'V1', unit: 'ROLL',
        quantity: 2, unitPrice: '500.00', discountPercent: 0, taxPercent: 0, ppnMode: 'EXCLUDE',
        discountAmount: '0.00', netAmount: '1000.00', taxAmount: '0.00', totalAmount: '1000.00',
        enteredUnit: 'ROLL', conversionFactor: 1, enteredQuantity: 2, enteredUnitPrice: '500.00',
        revenueAccountId: null, product: { id: 'p1', name: 'Produk 1', revenueAccountId: null },
    }],
    shippingAmount: '0.00', discountAmount: '0.00', taxAmount: '0.00', commercialTotal: '1000.00',
};

const pnlLine = (
    account: { code: string; type: string; category: string },
    entry: { id: string; referenceType: string | null; referenceId: string | null },
    debit: number,
    credit: number,
) => ({ debit, credit, account: { name: account.code, ...account }, journalEntry: entry });

describe('product-margin-service', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.journalLine.findMany).mockResolvedValue([
            pnlLine({ code: '4-1', type: 'REVENUE', category: 'OPERATING_REVENUE' }, { id: 'je-inv', referenceType: 'SALES_INVOICE', referenceId: 'inv-1' }, 0, 1000),
            pnlLine({ code: '5-1', type: 'EXPENSE', category: 'COGS' }, { id: 'je-cogs', referenceType: 'MANUAL_ENTRY', referenceId: 'mv-1' }, 600, 0),
            pnlLine({ code: '5-2', type: 'EXPENSE', category: 'COGS' }, { id: 'je-labor', referenceType: 'MANUAL_ENTRY', referenceId: null }, 100, 0),
            pnlLine({ code: '6-1', type: 'EXPENSE', category: 'OPERATING_EXPENSE' }, { id: 'je-opex', referenceType: null, referenceId: null }, 50, 0),
        ] as never);
        vi.mocked(prisma.invoice.findMany).mockResolvedValue([{ id: 'inv-1', commercialSnapshot: snapshot }] as never);
        vi.mocked(prisma.stockMovement.findMany).mockResolvedValue([{ id: 'mv-1', type: 'OUT', productVariantId: 'v1' }] as never);
        vi.mocked(prisma.productVariant.findMany).mockResolvedValue([
            { id: 'v1', name: 'Varian 1', skuCode: 'V1', primaryUnit: 'ROLL', product: { id: 'p1', name: 'Produk 1' } },
        ] as never);
        vi.mocked(getIncomeStatement).mockResolvedValue({ totalRevenue: 1000, totalCOGS: 700 } as never);
    });

    it('reads posted non-closing P&L lines and ties out to the income statement', async () => {
        const start = new Date('2026-11-01T00:00:00+07:00');
        const end = new Date('2026-11-30T23:59:59+07:00');
        const report = await getProductMarginReport(start, end);

        const where = vi.mocked(prisma.journalLine.findMany).mock.calls[0][0]?.where;
        expect(where?.journalEntry).toMatchObject({ status: 'POSTED', OR: expect.any(Array) });
        expect(prisma.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['inv-1'] } } }));
        expect(prisma.stockMovement.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['mv-1'] } } }));

        expect(report.rows).toEqual([expect.objectContaining({
            productVariantId: 'v1', productName: 'Produk 1', unit: 'ROLL', quantity: 2, revenue: 1000, cogs: 600, margin: 400,
        })]);
        expect(report.adjustments).toEqual([expect.objectContaining({ kind: 'PERIOD_COST', cogs: 100 })]);
        expect(report.totals).toMatchObject({ revenue: 1000, cogs: 700, margin: 300 });
        expect(report.reconciliation).toMatchObject({ revenueDelta: 0, cogsDelta: 0, isBalanced: true });
    });

    it('flags a mismatch instead of hiding it', async () => {
        vi.mocked(getIncomeStatement).mockResolvedValue({ totalRevenue: 1200, totalCOGS: 700 } as never);
        const report = await getProductMarginReport(new Date('2026-11-01'), new Date('2026-11-30'));
        expect(report.reconciliation).toMatchObject({ revenueDelta: -200, isBalanced: false });
    });

    it('reports a malformed snapshot as invoice without detail', async () => {
        vi.mocked(prisma.invoice.findMany).mockResolvedValue([{ id: 'inv-1', commercialSnapshot: { broken: true } }] as never);
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const report = await getProductMarginReport(new Date('2026-11-01'), new Date('2026-11-30'));
        expect(report.adjustments.map((a) => a.kind)).toEqual(['INVOICE_WITHOUT_DETAIL', 'PERIOD_COST']);
        expect(report.rows.find((r) => r.productVariantId === 'v1')).toMatchObject({ revenue: 0, cogs: 600 });
        spy.mockRestore();
    });

    it('skips lookups when the period has no lines', async () => {
        vi.mocked(prisma.journalLine.findMany).mockResolvedValue([] as never);
        vi.mocked(getIncomeStatement).mockResolvedValue({ totalRevenue: 0, totalCOGS: 0 } as never);
        const report = await getProductMarginReport(new Date('2026-11-01'), new Date('2026-11-30'));
        expect(prisma.invoice.findMany).not.toHaveBeenCalled();
        expect(prisma.stockMovement.findMany).not.toHaveBeenCalled();
        expect(prisma.productVariant.findMany).not.toHaveBeenCalled();
        expect(report.totals).toMatchObject({ revenue: 0, cogs: 0, marginPercent: null });
    });
});
