import { describe, expect, it } from 'vitest';
import {
    FIXED_ASSET_CSV_HEADERS,
    buildFixedAssetCsvRows,
} from '../fixed-asset-report-csv';
import {
    DEFAULT_SORT,
    buildReportView,
    type SortState,
} from '../fixed-asset-report-view';
import {
    buildFixedAssetReport,
    FILTER_ALL,
    type FixedAssetCard,
} from '@/services/finance/fixed-asset-report-builder';

function card(overrides: Partial<FixedAssetCard> = {}): FixedAssetCard {
    return {
        id: 'fa-1',
        assetCode: 'FA-001',
        name: 'Mesin A',
        category: 'Mesin',
        purchaseDate: '2026-01-10T03:00:00.000Z',
        purchaseValue: 1200000,
        scrapValue: 0,
        usefulLifeMonths: 12,
        status: 'ACTIVE',
        locationId: null,
        locationName: null,
        assetAccountId: 'acc-1',
        assetAccountCode: '1210',
        assetAccountName: 'Mesin',
        accumAccountId: 'acc-2',
        accumAccountCode: '1290',
        accumAccountName: 'Akumulasi',
        purchaseOrderNumber: 'PO-001',
        goodsReceiptNumber: null,
        ...overrides,
    };
}

const FILTERS = {
    asOf: '2026-03-15',
    status: 'ALL' as const,
    locationId: FILTER_ALL,
    accountId: FILTER_ALL,
};

function csvRows(
    cards: FixedAssetCard[],
    options: { grouped?: boolean; sort?: SortState } = {},
) {
    const report = buildFixedAssetReport({
        cards,
        glTotals: [],
        filters: FILTERS,
    });
    const view = buildReportView(
        report,
        options.sort ?? DEFAULT_SORT,
        options.grouped ?? true,
    );
    return buildFixedAssetCsvRows(view);
}

describe('buildFixedAssetCsvRows', () => {
    it('emits asset rows, a subtotal per account, then a grand total', () => {
        const rows = csvRows([card(), card({ id: 'b', assetCode: 'FA-002' })]);

        expect(rows).toHaveLength(4);
        expect(rows[0][0]).toBe(1);
        expect(rows[1][0]).toBe(2);
        expect(rows[2][2]).toBe('Subtotal 1210 - Mesin');
        expect(rows[3][2]).toBe('TOTAL');
        expect(rows.every((row) => row.length === FIXED_ASSET_CSV_HEADERS.length)).toBe(
            true,
        );
    });

    it('formats dates, rupiah and status in Indonesian conventions', () => {
        const [row] = csvRows([card()]);

        expect(row[5]).toBe('10 Jan 2026');
        expect(row[6]).toBe('1200000');
        expect(row[12]).toBe('300000');
        expect(row[13]).toBe('900000');
        expect(row[14]).toBe('Aktif');
        expect(row[15]).toBe('PO-001');
    });

    it('places remaining life right after months used, matching the table', () => {
        const [row] = csvRows([card()]);

        expect(FIXED_ASSET_CSV_HEADERS.indexOf('Sisa Umur (bln)')).toBe(
            FIXED_ASSET_CSV_HEADERS.indexOf('Bulan Terpakai') + 1,
        );
        expect(row[10]).toBe(3);
        expect(row[11]).toBe(9);
    });

    it('follows the displayed sort order', () => {
        const rows = csvRows(
            [
                card({ id: 'a', assetCode: 'FA-001', purchaseValue: 100 }),
                card({ id: 'b', assetCode: 'FA-002', purchaseValue: 900 }),
            ],
            { sort: { key: 'purchaseValue', direction: 'desc' } },
        );

        expect(rows[0][1]).toBe('FA-002');
        expect(rows[1][1]).toBe('FA-001');
    });

    it('omits subtotal rows when ungrouped but keeps the grand total', () => {
        const rows = csvRows(
            [
                card(),
                card({
                    id: 'b',
                    assetCode: 'FA-002',
                    assetAccountId: 'acc-9',
                    assetAccountCode: '1220',
                    assetAccountName: 'Kendaraan',
                }),
            ],
            { grouped: false },
        );

        expect(rows).toHaveLength(3);
        expect(rows.slice(0, 2).map((row) => row[0])).toEqual([1, 2]);
        expect(rows[2][2]).toBe('TOTAL');
    });

    it('returns only the zero grand total row for an empty report', () => {
        const rows = csvRows([]);

        expect(rows).toHaveLength(1);
        expect(rows[0][6]).toBe('0');
    });
});
