import { describe, expect, it } from 'vitest';
import {
    allocateCents,
    buildProductMargin,
    classifyPnlAccount,
    incomeStatementAmount,
    type MarginJournalLine,
    type ProductMarginInput,
    type VariantInfo,
} from '../product-margin';

const variant = (name: string, productId = 'product-a'): VariantInfo => ({
    name,
    skuCode: name.toUpperCase(),
    unit: 'ROLL',
    productId,
    productName: productId === 'product-a' ? 'Produk A' : 'Produk B',
});

function line(partial: Partial<MarginJournalLine>): MarginJournalLine {
    return {
        journalId: 'je-1',
        referenceType: null,
        referenceId: null,
        side: 'REVENUE',
        accountCode: '4-100',
        accountName: 'Penjualan',
        amount: 0,
        ...partial,
    };
}

function input(partial: Partial<ProductMarginInput>): ProductMarginInput {
    return {
        lines: [],
        invoiceItems: new Map(),
        movements: new Map(),
        variants: new Map([
            ['v1', variant('v1')],
            ['v2', variant('v2')],
            ['v3', variant('v3', 'product-b')],
        ]),
        ...partial,
    };
}

describe('product-margin attribution', () => {
    it('mirrors the income statement sign and category rules', () => {
        expect(incomeStatementAmount('REVENUE', 0, 100)).toBe(100);
        expect(incomeStatementAmount('EXPENSE', 100, 0)).toBe(100);
        expect(classifyPnlAccount('REVENUE', 'OPERATING_REVENUE')).toBe('REVENUE');
        expect(classifyPnlAccount('EXPENSE', 'COGS')).toBe('COGS');
        expect(classifyPnlAccount('EXPENSE', 'OPERATING_EXPENSE')).toBeNull();
        expect(classifyPnlAccount('REVENUE', 'OTHER_REVENUE')).toBeNull();
        expect(classifyPnlAccount('REVENUE', 'CURRENT_ASSET')).toBe('REVENUE');
        expect(classifyPnlAccount('EXPENSE', 'CURRENT_ASSET')).toBeNull();
    });

    it('allocates cents exactly, remainder on the heaviest weight', () => {
        expect(allocateCents(1000, [1, 1, 1])).toEqual([334, 333, 333]);
        expect(allocateCents(1000, [1, 2])).toEqual([333, 667]);
        expect(allocateCents(500, [0, 0])).toBeNull();
        expect(allocateCents(500, [])).toBeNull();
    });

    it('splits an invoice journal pro rata to snapshot net amounts and ties out', () => {
        const result = buildProductMargin(input({
            lines: [
                line({ referenceType: 'SALES_INVOICE', referenceId: 'inv-1', amount: 700 }),
                line({ referenceType: 'SALES_INVOICE', referenceId: 'inv-1', accountCode: '4-200', amount: 300 }),
                line({ journalId: 'je-2', side: 'COGS', referenceType: 'MANUAL_ENTRY', referenceId: 'mv-1', accountCode: '5-001', amount: 400 }),
            ],
            invoiceItems: new Map([['inv-1', [
                { productVariantId: 'v1', quantity: 3, netAmount: '750.00' },
                { productVariantId: 'v2', quantity: 1, netAmount: '250.00' },
            ]]]),
            movements: new Map([['mv-1', { productVariantId: 'v1', isReturn: false }]]),
        }));

        const v1 = result.rows.find((r) => r.productVariantId === 'v1');
        expect(v1).toMatchObject({ revenue: 750, cogs: 400, margin: 350, quantity: 3 });
        expect(v1?.marginPercent).toBeCloseTo(46.67, 2);
        expect(result.rows.find((r) => r.productVariantId === 'v2')).toMatchObject({ revenue: 250, cogs: 0, margin: 250 });
        expect(result.totals).toMatchObject({ revenue: 1000, cogs: 400, margin: 600 });
        expect(result.adjustments).toEqual([]);
        expect(result.groups).toEqual([
            expect.objectContaining({ productId: 'product-a', variantCount: 2, revenue: 1000, cogs: 400 }),
        ]);
    });

    it('keeps both sides of a return in the return row', () => {
        const result = buildProductMargin(input({
            lines: [
                line({ journalId: 'ret-1', referenceType: 'SALES_RETURN', referenceId: 'r1', accountCode: '4-300', amount: -200 }),
                line({ journalId: 'ret-2', side: 'COGS', referenceType: 'MANUAL_ENTRY', referenceId: 'mv-ret', accountCode: '5-001', amount: -120 }),
            ],
            movements: new Map([['mv-ret', { productVariantId: 'v1', isReturn: true }]]),
        }));

        expect(result.rows).toEqual([]);
        expect(result.adjustments).toEqual([
            expect.objectContaining({ kind: 'RETURN', revenue: -200, cogs: -120, margin: -80, journalCount: 2 }),
        ]);
        expect(result.totals.margin).toBe(-80);
    });

    it('puts unlinked revenue and cost in explicit non-product rows', () => {
        const result = buildProductMargin(input({
            lines: [
                line({ journalId: 'inv-j', referenceType: 'SALES_INVOICE', referenceId: 'legacy', amount: 500 }),
                line({ journalId: 'man', referenceType: 'MANUAL_ENTRY', referenceId: 'x', amount: 12 }),
                line({ journalId: 'labor', side: 'COGS', referenceType: 'MANUAL_ENTRY', accountCode: '5-012', accountName: 'Tenaga Kerja', amount: 90 }),
                line({ journalId: 'prod', side: 'COGS', referenceType: 'MANUAL_ENTRY', referenceId: 'production-order-1', accountCode: '5-031', accountName: 'Listrik', amount: 10 }),
            ],
            invoiceItems: new Map([['legacy', null]]),
        }));

        expect(result.rows).toEqual([]);
        expect(result.adjustments.map((a) => a.kind)).toEqual(['INVOICE_WITHOUT_DETAIL', 'OTHER_REVENUE', 'PERIOD_COST']);
        const period = result.adjustments.find((a) => a.kind === 'PERIOD_COST');
        expect(period).toMatchObject({ cogs: 100, journalCount: 2 });
        expect(period?.accounts).toEqual([
            { code: '5-012', name: 'Tenaga Kerja', amount: 90 },
            { code: '5-031', name: 'Listrik', amount: 10 },
        ]);
        expect(result.totals).toMatchObject({ revenue: 512, cogs: 100 });
        expect(result.productTotals).toMatchObject({ revenue: 0, cogs: 0, marginPercent: null });
    });

    it('treats an invoice without positive item weights as without detail', () => {
        const result = buildProductMargin(input({
            lines: [line({ referenceType: 'SALES_INVOICE', referenceId: 'inv-free', amount: 50 })],
            invoiceItems: new Map([['inv-free', [{ productVariantId: 'v1', quantity: 1, netAmount: '0.00' }]]]),
        }));

        expect(result.rows).toEqual([]);
        expect(result.adjustments[0]).toMatchObject({ kind: 'INVOICE_WITHOUT_DETAIL', revenue: 50 });
    });

    it('sorts variants and groups by margin descending', () => {
        const result = buildProductMargin(input({
            lines: [
                line({ referenceType: 'SALES_INVOICE', referenceId: 'inv-1', amount: 300 }),
            ],
            invoiceItems: new Map([['inv-1', [
                { productVariantId: 'v1', quantity: 1, netAmount: '100.00' },
                { productVariantId: 'v3', quantity: 1, netAmount: '200.00' },
            ]]]),
        }));

        expect(result.rows.map((r) => r.productVariantId)).toEqual(['v3', 'v1']);
        expect(result.groups.map((g) => g.productId)).toEqual(['product-b', 'product-a']);
    });
});
