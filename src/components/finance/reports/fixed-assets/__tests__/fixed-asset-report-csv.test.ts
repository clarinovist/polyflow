import { describe, expect, it } from 'vitest';
import {
    FIXED_ASSET_CSV_HEADERS,
    buildFixedAssetCsvRows,
} from '../fixed-asset-report-csv';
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

describe('buildFixedAssetCsvRows', () => {
    it('emits asset rows, a subtotal per account, then a grand total', () => {
        const report = buildFixedAssetReport({
            cards: [card(), card({ id: 'b', assetCode: 'FA-002' })],
            glTotals: [],
            filters: FILTERS,
        });

        const rows = buildFixedAssetCsvRows(report);

        expect(rows).toHaveLength(4);
        expect(rows[0][0]).toBe(1);
        expect(rows[1][0]).toBe(2);
        expect(rows[2][2]).toBe('Subtotal 1210 Mesin');
        expect(rows[3][2]).toBe('TOTAL');
        expect(rows.every((row) => row.length === FIXED_ASSET_CSV_HEADERS.length)).toBe(
            true,
        );
    });

    it('formats dates, rupiah and status in Indonesian conventions', () => {
        const report = buildFixedAssetReport({
            cards: [card()],
            glTotals: [],
            filters: FILTERS,
        });

        const [row] = buildFixedAssetCsvRows(report);

        expect(row[5]).toBe('10 Jan 2026');
        expect(row[6]).toBe('1200000');
        expect(row[11]).toBe('300000');
        expect(row[12]).toBe('900000');
        expect(row[13]).toBe('Aktif');
        expect(row[14]).toBe('PO-001');
    });

    it('returns only the zero grand total row for an empty report', () => {
        const report = buildFixedAssetReport({
            cards: [],
            glTotals: [],
            filters: FILTERS,
        });

        const rows = buildFixedAssetCsvRows(report);

        expect(rows).toHaveLength(1);
        expect(rows[0][6]).toBe('0');
    });
});
