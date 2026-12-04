// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';

const { mockReconciliation, mockDownloadCsv } = vi.hoisted(() => ({
    mockReconciliation: vi.fn(),
    mockDownloadCsv: vi.fn(),
}));

vi.mock('@/actions/finance/accounting', () => ({
    getInventoryAdjustmentReconciliation: mockReconciliation,
}));
vi.mock('@/lib/utils/csv-export', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/utils/csv-export')>()),
    downloadCsv: mockDownloadCsv,
}));

import { InventoryAdjustmentEventsTable } from '../InventoryAdjustmentEventsTable';
import { InventoryAdjustmentProductRecap } from '../InventoryAdjustmentProductRecap';

function event(
    overrides: Partial<InventoryAdjustmentReportEvent>,
): InventoryAdjustmentReportEvent {
    return {
        journalId: 'j1',
        journalNumber: 'JE-001',
        movementId: 'm1',
        direction: 'GAIN',
        effectiveDate: '2026-11-10',
        recordedAt: '2026-11-10T03:00:00.000Z',
        productVariantId: 'v1',
        productName: 'Sedotan',
        variantName: 'Sedotan Hitam',
        unit: 'KG',
        locationName: 'Gudang A',
        quantity: 10,
        amount: 100000,
        unitCost: 10000,
        costBasis: 'SNAPSHOT',
        sourceType: 'STOCK_OPNAME',
        sourceId: 'o1',
        sourceLabel: 'OPN-001',
        reason: 'OPN-001',
        actorName: 'Budi',
        systemQuantity: 50,
        countedQuantity: 60,
        ...overrides,
    };
}

const events = [
    event({ journalId: 'a', productVariantId: 'v1', productName: 'Sedotan', variantName: 'Sedotan Hitam', direction: 'GAIN', quantity: 5, amount: 5000, effectiveDate: '2026-11-02' }),
    event({ journalId: 'b', productVariantId: 'v1', productName: 'Sedotan', variantName: 'Sedotan Hitam', direction: 'LOSS', quantity: 2, amount: 2000, effectiveDate: '2026-11-03', locationName: 'Gudang B' }),
    event({ journalId: 'c', productVariantId: 'v2', productName: 'Karung', variantName: 'Karung', direction: 'LOSS', quantity: 1, amount: 9000, effectiveDate: '2026-11-04', sourceType: 'STOCK_ADJUSTMENT', sourceId: null, sourceLabel: 'ADJ-1', systemQuantity: null, countedQuantity: null }),
];

// The main table is the one without an aria-label (the per-unit summary has one);
// rowgroups: [thead, tbody, tfoot?] — read only the body rows.
const mainTable = () =>
    screen.getAllByRole('table').find((table) => !table.getAttribute('aria-label'))!;
const bodyRows = () =>
    within(within(mainTable()).getAllByRole('rowgroup')[1]).getAllByRole('row');
const productOrder = () =>
    bodyRows()
        .map((row) => within(row).queryAllByRole('cell')[1]?.textContent ?? '')
        .filter(Boolean);

describe('InventoryAdjustmentEventsTable', () => {
    beforeEach(() => vi.clearAllMocks());

    it('sorts by a column header and flips on the second click', () => {
        render(<InventoryAdjustmentEventsTable events={events} csvFilename="x.csv" />);
        // default: newest date first
        expect(productOrder()[0]).toBe('2026-11-04');

        const sortNominal = screen.getByRole('button', { name: /Urutkan berdasarkan Nominal/ });
        fireEvent.click(sortNominal);
        expect(productOrder()).toEqual(['2026-11-04', '2026-11-02', '2026-11-03']);
        fireEvent.click(sortNominal);
        expect(productOrder()).toEqual(['2026-11-03', '2026-11-02', '2026-11-04']);
    });

    it('filters by search, shows the filtered total and exports the visible rows', () => {
        render(<InventoryAdjustmentEventsTable events={events} csvFilename="x.csv" />);

        fireEvent.change(screen.getByRole('searchbox', { name: 'Cari kejadian stok' }), {
            target: { value: 'karung' },
        });
        expect(screen.getByText('Total 1 kejadian (dari 3)')).toBeTruthy();
        expect(screen.getByText('Penyesuaian')).toBeTruthy();
        expect(screen.getByText('—')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Unduh CSV' }));
        expect(mockDownloadCsv).toHaveBeenCalledTimes(1);
        const [filename, , rows] = mockDownloadCsv.mock.calls[0];
        expect(filename).toBe('x.csv');
        expect(rows).toHaveLength(1);

        fireEvent.change(screen.getByRole('searchbox', { name: 'Cari kejadian stok' }), {
            target: { value: 'tidak ada' },
        });
        expect(screen.getByText('Tidak ada kejadian yang cocok dengan pencarian.')).toBeTruthy();
    });

    it('toggles the detail row', () => {
        render(<InventoryAdjustmentEventsTable events={events} csvFilename="x.csv" />);
        const toggle = screen.getByRole('button', { name: 'Rincian Karung 2026-11-04' });

        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByRole('link', { name: 'Kartu stok' }).getAttribute('href')).toContain('/warehouse/inventory/v2');
        fireEvent.click(toggle);
        expect(screen.queryByRole('link', { name: 'Kartu stok' })).toBeNull();
    });
});

describe('InventoryAdjustmentProductRecap', () => {
    const period = [new Date('2026-11-01T00:00:00+07:00'), new Date('2026-11-30T23:59:59+07:00')] as const;

    beforeEach(() => vi.clearAllMocks());

    it('shows totals, the top contributor and nets per product', async () => {
        mockReconciliation.mockResolvedValue({ success: true, data: { accounts: [], events } });
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);

        expect(await screen.findByText('2 produk · 3 kejadian')).toBeTruthy();
        expect(screen.getByText('Karung', { selector: 'span.font-medium.text-foreground' })).toBeTruthy();
        expect(screen.getByText('2 produk · 3 kejadian')).toBeTruthy();
        expect(screen.getByText('Beda lokasi')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Kurang bersih (1)' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Lebih bersih (1)' })).toBeTruthy();
    });

    it('sorts by product, searches, and exports the visible rows', async () => {
        mockReconciliation.mockResolvedValue({ success: true, data: { accounts: [], events } });
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);
        await screen.findByText('2 produk · 3 kejadian');

        const names = () =>
            bodyRows().map((row) => within(row).queryAllByRole('cell')[1]?.textContent ?? '');
        expect(names()[0]).toBe('Karung');
        fireEvent.click(screen.getByRole('button', { name: /Urutkan berdasarkan Produk/ }));
        fireEvent.click(screen.getByRole('button', { name: /Urutkan berdasarkan Produk/ }));
        expect(names()[0]).toContain('Sedotan');

        fireEvent.change(screen.getByRole('searchbox', { name: 'Cari produk' }), {
            target: { value: 'hitam' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Unduh CSV' }));
        const [filename, headers, rows] = mockDownloadCsv.mock.calls[0];
        expect(filename).toBe('selisih-stok-rekap-per-produk_2026-11-01_sd_2026-11-30.csv');
        expect(headers[0]).toBe('Produk');
        expect(rows).toHaveLength(1);

        fireEvent.change(screen.getByRole('searchbox', { name: 'Cari produk' }), {
            target: { value: 'zzz' },
        });
        expect(screen.getByText('Tidak ada produk yang cocok dengan saringan.')).toBeTruthy();
    });

    it('shows the server error', async () => {
        mockReconciliation.mockResolvedValue({ success: false, error: 'Akses ditolak' });
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);
        expect(await screen.findByText('Akses ditolak')).toBeTruthy();
    });

    it('shows a fallback message when the request throws', async () => {
        mockReconciliation.mockRejectedValue(new Error('network'));
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);
        expect(await screen.findByText('Rekap per produk belum dapat dimuat.')).toBeTruthy();
    });

    it('shows an empty state for a period without adjustments', async () => {
        mockReconciliation.mockResolvedValue({ success: true, data: { accounts: [], events: [] } });
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);
        expect(await screen.findByText('Tidak ada selisih stok pada periode ini.')).toBeTruthy();
    });

    it('does not refetch when re-rendered with equal dates', async () => {
        mockReconciliation.mockResolvedValue({ success: true, data: { accounts: [], events: [] } });
        const { rerender } = render(
            <InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />,
        );
        await screen.findByText('Tidak ada selisih stok pada periode ini.');
        rerender(
            <InventoryAdjustmentProductRecap
                startDate={new Date(period[0].getTime())}
                endDate={new Date(period[1].getTime())}
            />,
        );
        expect(mockReconciliation).toHaveBeenCalledTimes(1);
    });
    it('analyses by qty: unit filter, offset column and value ≠ qty filter', async () => {
        mockReconciliation.mockResolvedValue({
            success: true,
            data: {
                accounts: [],
                events: [
                    ...events,
                    event({ journalId: 'k1', productVariantId: 'v3', productName: 'Roll', variantName: 'Roll', unit: 'KARTON', direction: 'GAIN', quantity: 10, amount: 1000 }),
                    event({ journalId: 'k2', productVariantId: 'v3', productName: 'Roll', variantName: 'Roll', unit: 'KARTON', direction: 'LOSS', quantity: 10, amount: 9000 }),
                ],
            },
        });
        render(<InventoryAdjustmentProductRecap startDate={period[0]} endDate={period[1]} />);
        await screen.findByText('3 produk · 5 kejadian');

        expect(screen.getByRole('table', { name: 'Ringkasan qty per satuan' })).toBeTruthy();
        expect(screen.getByText('1 di antaranya nilai ≠ qty')).toBeTruthy();
        expect(screen.getByText('100%')).toBeTruthy();
        expect(screen.getByText('40%')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Nilai ≠ qty (1)' }));
        const names = () => bodyRows().map((row) => within(row).queryAllByRole('cell')[1]?.textContent ?? '');
        expect(names()).toEqual(['Roll']);

        fireEvent.click(screen.getByRole('button', { name: 'Semua (3)' }));
        fireEvent.change(screen.getByRole('combobox', { name: 'Satuan' }), { target: { value: 'KG' } });
        expect(names()).toHaveLength(2);
        expect(screen.getByRole('button', { name: 'Semua (2)' })).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: /Urutkan berdasarkan Qty kurang/ }));
        expect(names()[0]).toContain('Sedotan');
    });
});
