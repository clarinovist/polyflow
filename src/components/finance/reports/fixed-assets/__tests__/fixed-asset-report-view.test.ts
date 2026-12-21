import { describe, expect, it } from 'vitest';
import {
    DEFAULT_SORT,
    buildReportView,
    nextSort,
    type SortState,
} from '../fixed-asset-report-view';
import type {
    FixedAssetReport,
    FixedAssetReportGroup,
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';

const ZERO_TOTALS: FixedAssetTotals = {
    purchaseValue: 0,
    accumulatedDepreciation: 0,
    bookValue: 0,
    monthlyDepreciation: 0,
};

function row(overrides: Partial<FixedAssetReportRow> = {}): FixedAssetReportRow {
    return {
        id: 'id-1',
        assetCode: 'FA-001',
        name: 'Mesin',
        category: 'Mesin',
        locationName: 'Gudang',
        purchaseDate: '2026-01-10',
        purchaseValue: 1000,
        scrapValue: 0,
        usefulLifeMonths: 12,
        monthlyDepreciation: 100,
        monthsUsed: 3,
        remainingMonths: 9,
        accumulatedDepreciation: 300,
        bookValue: 700,
        status: 'ACTIVE',
        statusLabel: 'Aktif',
        source: '',
        ...overrides,
    };
}

function group(
    accountId: string,
    accountCode: string,
    rows: FixedAssetReportRow[],
): FixedAssetReportGroup {
    return {
        accountId,
        accountCode,
        accountName: `Akun ${accountCode}`,
        rows,
        subtotal: { ...ZERO_TOTALS, purchaseValue: 42 },
    };
}

function report(groups: FixedAssetReportGroup[]): FixedAssetReport {
    return {
        asOf: '2026-03-15',
        groups,
        grandTotal: { ...ZERO_TOTALS, purchaseValue: 99 },
        rowCount: groups.reduce((sum, g) => sum + g.rows.length, 0),
        reconciliation: { assetAccounts: [], accumulatedAccounts: [] },
        filterOptions: { locations: [], accounts: [] },
    };
}

const codes = (rows: FixedAssetReportRow[]) => rows.map((r) => r.assetCode);

describe('nextSort', () => {
    it('starts text columns ascending', () => {
        const start: SortState = { key: 'bookValue', direction: 'desc' };

        expect(nextSort(start, 'name')).toEqual({ key: 'name', direction: 'asc' });
        expect(nextSort(start, 'locationName').direction).toBe('asc');
        expect(nextSort(start, 'assetCode').direction).toBe('asc');
    });

    it('starts numeric and date columns descending (largest or newest first)', () => {
        expect(nextSort(DEFAULT_SORT, 'purchaseValue')).toEqual({
            key: 'purchaseValue',
            direction: 'desc',
        });
        expect(nextSort(DEFAULT_SORT, 'purchaseDate').direction).toBe('desc');
        expect(nextSort(DEFAULT_SORT, 'remainingMonths').direction).toBe('desc');
    });

    it('toggles direction when the same column is clicked again', () => {
        const once = nextSort(DEFAULT_SORT, 'purchaseValue');
        const twice = nextSort(once, 'purchaseValue');
        const thrice = nextSort(twice, 'purchaseValue');

        expect(twice.direction).toBe('asc');
        expect(thrice.direction).toBe('desc');
        expect(nextSort(DEFAULT_SORT, 'assetCode').direction).toBe('desc');
    });
});

describe('buildReportView sorting', () => {
    const rows = [
        row({ id: 'a', assetCode: 'FA-10', bookValue: 500 }),
        row({ id: 'b', assetCode: 'FA-2', bookValue: 900 }),
        row({ id: 'c', assetCode: 'FA-1', bookValue: 100 }),
    ];

    it('sorts codes naturally by default', () => {
        const view = buildReportView(report([group('g', '1', rows)]), DEFAULT_SORT, false);

        expect(codes(view.sections[0].rows)).toEqual(['FA-1', 'FA-2', 'FA-10']);
    });

    it('sorts numeric columns in both directions', () => {
        const data = report([group('g', '1', rows)]);

        const desc = buildReportView(data, { key: 'bookValue', direction: 'desc' }, true);
        const asc = buildReportView(data, { key: 'bookValue', direction: 'asc' }, true);

        expect(codes(desc.sections[0].rows)).toEqual(['FA-2', 'FA-10', 'FA-1']);
        expect(codes(asc.sections[0].rows)).toEqual(['FA-1', 'FA-10', 'FA-2']);
    });

    it('compares purchase dates by time', () => {
        const data = report([
            group('g', '1', [
                row({ id: 'a', assetCode: 'A', purchaseDate: '2026-02-01' }),
                row({ id: 'b', assetCode: 'B', purchaseDate: '2025-12-31' }),
                row({ id: 'c', assetCode: 'C', purchaseDate: '2026-03-01' }),
            ]),
        ]);

        const view = buildReportView(data, { key: 'purchaseDate', direction: 'desc' }, true);

        expect(codes(view.sections[0].rows)).toEqual(['C', 'A', 'B']);
    });

    it('sorts text columns case-insensitively with numeric awareness', () => {
        const data = report([
            group('g', '1', [
                row({ id: 'a', assetCode: 'A', name: 'mesin 10' }),
                row({ id: 'b', assetCode: 'B', name: 'Mesin 2' }),
                row({ id: 'c', assetCode: 'C', name: 'Bor' }),
            ]),
        ]);

        const view = buildReportView(data, { key: 'name', direction: 'asc' }, true);

        expect(codes(view.sections[0].rows)).toEqual(['C', 'B', 'A']);
    });

    it('keeps rows without a location last in both directions', () => {
        const data = report([
            group('g', '1', [
                row({ id: 'a', assetCode: 'A', locationName: null }),
                row({ id: 'b', assetCode: 'B', locationName: 'Gudang B' }),
                row({ id: 'c', assetCode: 'C', locationName: 'Gudang A' }),
            ]),
        ]);

        const asc = buildReportView(data, { key: 'locationName', direction: 'asc' }, true);
        const desc = buildReportView(data, { key: 'locationName', direction: 'desc' }, true);

        expect(codes(asc.sections[0].rows)).toEqual(['C', 'B', 'A']);
        expect(codes(desc.sections[0].rows)).toEqual(['B', 'C', 'A']);
    });

    it('breaks ties by asset code ascending regardless of direction', () => {
        const data = report([
            group('g', '1', [
                row({ id: 'a', assetCode: 'FA-3', remainingMonths: 5 }),
                row({ id: 'b', assetCode: 'FA-1', remainingMonths: 5 }),
                row({ id: 'c', assetCode: 'FA-2', remainingMonths: 5 }),
            ]),
        ]);

        const desc = buildReportView(data, { key: 'remainingMonths', direction: 'desc' }, true);
        const asc = buildReportView(data, { key: 'remainingMonths', direction: 'asc' }, true);

        expect(codes(desc.sections[0].rows)).toEqual(['FA-1', 'FA-2', 'FA-3']);
        expect(codes(asc.sections[0].rows)).toEqual(['FA-1', 'FA-2', 'FA-3']);
    });
});

describe('buildReportView grouping', () => {
    const data = report([
        group('g1', '1200', [
            row({ id: 'a', assetCode: 'A', purchaseValue: 10 }),
            row({ id: 'b', assetCode: 'B', purchaseValue: 30 }),
        ]),
        group('g2', '1210', [row({ id: 'c', assetCode: 'C', purchaseValue: 20 })]),
    ]);
    const bySize: SortState = { key: 'purchaseValue', direction: 'desc' };

    it('keeps one section per account with titles and subtotals when grouped', () => {
        const view = buildReportView(data, bySize, true);

        expect(view.sections.map((s) => s.key)).toEqual(['g1', 'g2']);
        expect(view.sections[0].title).toBe('1200 - Akun 1200');
        expect(codes(view.sections[0].rows)).toEqual(['B', 'A']);
        expect(view.sections[0].subtotal?.purchaseValue).toBe(42);
        expect(view.grandTotal).toBe(data.grandTotal);
    });

    it('merges everything into one untitled section without subtotal when ungrouped', () => {
        const view = buildReportView(data, bySize, false);

        expect(view.sections).toHaveLength(1);
        expect(view.sections[0].title).toBeNull();
        expect(view.sections[0].subtotal).toBeNull();
        expect(codes(view.sections[0].rows)).toEqual(['B', 'C', 'A']);
        expect(view.grandTotal).toBe(data.grandTotal);
    });

    it('returns no sections for an empty report in either mode', () => {
        const empty = report([]);

        expect(buildReportView(empty, DEFAULT_SORT, true).sections).toEqual([]);
        expect(buildReportView(empty, DEFAULT_SORT, false).sections).toEqual([]);
    });

    it('does not mutate the original report', () => {
        const before = JSON.stringify(data);

        buildReportView(data, bySize, true);
        buildReportView(data, bySize, false);

        expect(JSON.stringify(data)).toBe(before);
        expect(codes(data.groups[0].rows)).toEqual(['A', 'B']);
    });
});
