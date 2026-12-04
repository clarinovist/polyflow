// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductMarginReportClient, type ProductMarginReportData } from '../ProductMarginReportClient';

vi.mock('@/lib/utils/csv-export', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/utils/csv-export')>()),
    downloadCsv: vi.fn(),
}));

import { downloadCsv } from '@/lib/utils/csv-export';

const totals = (revenue: number, cogs: number) => ({
    revenue, cogs, margin: revenue - cogs, marginPercent: revenue ? ((revenue - cogs) / revenue) * 100 : null,
});

function data(isBalanced = true): ProductMarginReportData {
    return {
        rows: [
            { productVariantId: 'v1', variantName: 'Varian Hitam', skuCode: 'VH', unit: 'ROLL', productId: 'p1', productName: 'Produk A', quantity: 2, revenue: 1000, cogs: 600, margin: 400, marginPercent: 40 },
            { productVariantId: 'v2', variantName: 'Varian Biru', skuCode: 'VB', unit: 'ROLL', productId: 'p1', productName: 'Produk A', quantity: 1, revenue: 500, cogs: 550, margin: -50, marginPercent: -10 },
        ],
        groups: [{ productId: 'p1', productName: 'Produk A', variantCount: 2, ...totals(1500, 1150) }],
        adjustments: [{ kind: 'PERIOD_COST', revenue: 0, cogs: 100, margin: -100, journalCount: 1, accounts: [{ code: '5-2', name: 'Tenaga Kerja', amount: 100 }] }],
        productTotals: totals(1500, 1150),
        totals: totals(1500, 1250),
        reconciliation: {
            incomeStatementRevenue: isBalanced ? 1500 : 1600,
            incomeStatementCogs: 1250,
            revenueDelta: isBalanced ? 0 : -100,
            cogsDelta: 0,
            isBalanced,
        },
    };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('ProductMarginReportClient', () => {
    it('lists variants by margin and confirms the tie-out to Laba Rugi', () => {
        render(<ProductMarginReportClient data={data()} fileSuffix="2026-11-01_2026-11-30" />);
        const names = screen.getAllByText(/^Varian (Hitam|Biru)$/).map((el) => el.textContent);
        expect(names).toEqual(['Varian Hitam', 'Varian Biru']);
        expect(screen.getByText(/cocok dengan Laba Rugi/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows a visible mismatch warning instead of hiding a difference', () => {
        render(<ProductMarginReportClient data={data(false)} fileSuffix="x" />);
        expect(screen.getByRole('alert').textContent).toContain('Total tidak cocok dengan Laba Rugi');
    });

    it('filters by search and exports products plus non-product rows', () => {
        render(<ProductMarginReportClient data={data()} fileSuffix="2026-11-01_2026-11-30" />);
        fireEvent.change(screen.getByLabelText('Cari produk'), { target: { value: 'biru' } });
        expect(screen.queryByText('Varian Hitam')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /CSV/ }));
        const [filename, , rows] = vi.mocked(downloadCsv).mock.calls[0];
        expect(filename).toBe('margin-per-produk_2026-11-01_2026-11-30.csv');
        expect(rows.map((row) => row[0])).toEqual(['Produk', 'Di luar produk']);
        expect(rows[1][1]).toBe('Biaya HPP periode (tidak per produk)');
    });
});
