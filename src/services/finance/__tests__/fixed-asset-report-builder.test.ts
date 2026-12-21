import { describe, expect, it } from 'vitest';
import {
    buildFixedAssetReport,
    FILTER_ALL,
    FILTER_NO_LOCATION,
    type FixedAssetCard,
    type FixedAssetReportFilters,
    type GlAccountTotals,
} from '../fixed-asset-report-builder';

function makeCard(overrides: Partial<FixedAssetCard> = {}): FixedAssetCard {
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
        locationId: 'loc-1',
        locationName: 'Gudang Utama',
        assetAccountId: 'acc-mesin',
        assetAccountCode: '1210',
        assetAccountName: 'Mesin',
        accumAccountId: 'acc-akum',
        accumAccountCode: '1290',
        accumAccountName: 'Akumulasi Penyusutan',
        purchaseOrderNumber: null,
        goodsReceiptNumber: null,
        ...overrides,
    };
}

const FILTERS: FixedAssetReportFilters = {
    asOf: '2026-03-15',
    status: 'ALL',
    locationId: FILTER_ALL,
    accountId: FILTER_ALL,
};

function build(
    cards: FixedAssetCard[],
    overrides: Partial<FixedAssetReportFilters> = {},
    glTotals: GlAccountTotals[] = [],
) {
    return buildFixedAssetReport({
        cards,
        glTotals,
        filters: { ...FILTERS, ...overrides },
    });
}

describe('buildFixedAssetReport', () => {
    it('returns an empty report with no rows or reconciliation when there are no assets', () => {
        const report = build([]);

        expect(report.groups).toEqual([]);
        expect(report.rowCount).toBe(0);
        expect(report.grandTotal).toEqual({
            purchaseValue: 0,
            accumulatedDepreciation: 0,
            bookValue: 0,
            monthlyDepreciation: 0,
        });
        expect(report.reconciliation.assetAccounts).toEqual([]);
        expect(report.reconciliation.accumulatedAccounts).toEqual([]);
    });

    it('computes depreciation from the straight-line schedule starting in the purchase month', () => {
        const report = build([makeCard()]);

        const row = report.groups[0].rows[0];
        expect(row.monthlyDepreciation).toBe(100000);
        expect(row.monthsUsed).toBe(3); // Jan, Feb, Mar
        expect(row.accumulatedDepreciation).toBe(300000);
        expect(row.bookValue).toBe(900000);
        expect(row.purchaseDate).toBe('2026-01-10');
        expect(row.statusLabel).toBe('Aktif');
    });

    it('reports remaining useful life in months and never goes negative', () => {
        const report = build([
            makeCard({ id: 'a', assetCode: 'FA-1' }),
            makeCard({ id: 'b', assetCode: 'FA-2', usefulLifeMonths: 2 }),
        ]);

        const [running, ended] = report.groups[0].rows;
        expect(running.remainingMonths).toBe(9); // 12 - 3
        expect(ended.remainingMonths).toBe(0);
    });

    it('excludes assets purchased after the as-of date', () => {
        const report = build([
            makeCard(),
            makeCard({
                id: 'fa-2',
                assetCode: 'FA-002',
                purchaseDate: '2026-03-16T03:00:00.000Z',
            }),
        ]);

        expect(report.rowCount).toBe(1);
        expect(report.reconciliation.assetAccounts[0].cardCount).toBe(1);
    });

    it('treats the as-of day itself in WIB as included', () => {
        // 2026-03-14T20:00Z = 2026-03-15 03:00 WIB
        const report = build([
            makeCard({ purchaseDate: '2026-03-14T20:00:00.000Z' }),
        ]);

        expect(report.rowCount).toBe(1);
    });

    it('groups rows by asset account sorted by account code then asset code', () => {
        const report = build([
            makeCard({ id: 'a', assetCode: 'FA-020' }),
            makeCard({ id: 'b', assetCode: 'FA-010' }),
            makeCard({
                id: 'c',
                assetCode: 'FA-005',
                assetAccountId: 'acc-bangunan',
                assetAccountCode: '1200',
                assetAccountName: 'Bangunan',
            }),
        ]);

        expect(report.groups.map((g) => g.accountCode)).toEqual(['1200', '1210']);
        expect(report.groups[1].rows.map((r) => r.assetCode)).toEqual([
            'FA-010',
            'FA-020',
        ]);
    });

    it('computes subtotals per group and a grand total', () => {
        const report = build([
            makeCard({ id: 'a', assetCode: 'FA-1' }),
            makeCard({ id: 'b', assetCode: 'FA-2', purchaseValue: 600000 }),
            makeCard({
                id: 'c',
                assetCode: 'FA-3',
                assetAccountId: 'acc-bangunan',
                assetAccountCode: '1200',
                assetAccountName: 'Bangunan',
                purchaseValue: 2400000,
            }),
        ]);

        const mesin = report.groups.find((g) => g.accountCode === '1210')!;
        expect(mesin.subtotal).toEqual({
            purchaseValue: 1800000,
            accumulatedDepreciation: 450000,
            bookValue: 1350000,
            monthlyDepreciation: 150000,
        });
        expect(report.grandTotal).toEqual({
            purchaseValue: 4200000,
            accumulatedDepreciation: 1050000,
            bookValue: 3150000,
            monthlyDepreciation: 350000,
        });
        expect(report.rowCount).toBe(3);
    });

    it('filters by status ACTIVE only when requested', () => {
        const cards = [
            makeCard({ id: 'a', assetCode: 'FA-1' }),
            makeCard({ id: 'b', assetCode: 'FA-2', status: 'DISPOSED' }),
        ];

        expect(build(cards, { status: 'ACTIVE' }).rowCount).toBe(1);
        const all = build(cards, { status: 'ALL' });
        expect(all.rowCount).toBe(2);
        expect(all.groups[0].rows[1].statusLabel).toBe('Dilepas');
    });

    it('filters by a specific location, by no location, and by account', () => {
        const cards = [
            makeCard({ id: 'a', assetCode: 'FA-1' }),
            makeCard({
                id: 'b',
                assetCode: 'FA-2',
                locationId: null,
                locationName: null,
            }),
            makeCard({
                id: 'c',
                assetCode: 'FA-3',
                locationId: 'loc-2',
                locationName: 'Kantor',
                assetAccountId: 'acc-bangunan',
                assetAccountCode: '1200',
                assetAccountName: 'Bangunan',
            }),
        ];

        expect(build(cards, { locationId: 'loc-1' }).rowCount).toBe(1);
        expect(
            build(cards, { locationId: FILTER_NO_LOCATION }).groups[0].rows[0]
                .assetCode,
        ).toBe('FA-2');
        expect(build(cards, { accountId: 'acc-bangunan' }).rowCount).toBe(1);
    });

    it('lists source document numbers joined together', () => {
        const report = build([
            makeCard({
                purchaseOrderNumber: 'PO-001',
                goodsReceiptNumber: 'GR-001',
            }),
            makeCard({ id: 'b', assetCode: 'FA-2', purchaseOrderNumber: 'PO-002' }),
            makeCard({ id: 'c', assetCode: 'FA-3' }),
        ]);

        const sources = report.groups[0].rows.map((r) => r.source);
        expect(sources).toEqual(['PO-001 / GR-001', 'PO-002', '']);
    });

    it('reconciles card totals against GL balances and reports differences', () => {
        const report = build(
            [makeCard(), makeCard({ id: 'b', assetCode: 'FA-2', purchaseValue: 600000 })],
            {},
            [
                { accountId: 'acc-mesin', debit: 1800000, credit: 0 },
                { accountId: 'acc-akum', debit: 0, credit: 400000 },
            ],
        );

        const [asset] = report.reconciliation.assetAccounts;
        expect(asset).toMatchObject({
            accountCode: '1210',
            cardTotal: 1800000,
            glBalance: 1800000,
            difference: 0,
        });
        const [accum] = report.reconciliation.accumulatedAccounts;
        expect(accum).toMatchObject({
            accountCode: '1290',
            cardTotal: 450000,
            glBalance: 400000,
            difference: 50000,
        });
    });

    it('treats an account without GL activity as zero balance', () => {
        const report = build([makeCard()]);

        expect(report.reconciliation.assetAccounts[0].glBalance).toBe(0);
        expect(report.reconciliation.assetAccounts[0].difference).toBe(1200000);
    });

    it('nets debit and credit on both reconciliation sides', () => {
        const report = build([makeCard()], {}, [
            { accountId: 'acc-mesin', debit: 1500000, credit: 300000 },
            { accountId: 'acc-akum', debit: 50000, credit: 350000 },
        ]);

        expect(report.reconciliation.assetAccounts[0].glBalance).toBe(1200000);
        expect(report.reconciliation.accumulatedAccounts[0].glBalance).toBe(300000);
    });

    it('sums one accumulated account shared by several asset accounts once per account', () => {
        const report = build(
            [
                makeCard({ id: 'a', assetCode: 'FA-1' }),
                makeCard({
                    id: 'b',
                    assetCode: 'FA-2',
                    assetAccountId: 'acc-bangunan',
                    assetAccountCode: '1200',
                    assetAccountName: 'Bangunan',
                }),
            ],
            {},
            [{ accountId: 'acc-akum', debit: 0, credit: 600000 }],
        );

        expect(report.reconciliation.assetAccounts).toHaveLength(2);
        expect(report.reconciliation.accumulatedAccounts).toHaveLength(1);
        expect(report.reconciliation.accumulatedAccounts[0]).toMatchObject({
            cardCount: 2,
            cardTotal: 600000,
            difference: 0,
        });
    });

    it('ignores the status, location and account filters in the reconciliation', () => {
        const report = build(
            [
                makeCard({ id: 'a', assetCode: 'FA-1' }),
                makeCard({ id: 'b', assetCode: 'FA-2', status: 'DISPOSED' }),
            ],
            { status: 'ACTIVE', locationId: 'loc-unknown' },
        );

        expect(report.rowCount).toBe(0);
        expect(report.reconciliation.assetAccounts[0].cardCount).toBe(2);
    });

    it('offers filter options built from every card', () => {
        const report = build(
            [
                makeCard({ id: 'a', assetCode: 'FA-1' }),
                makeCard({
                    id: 'b',
                    assetCode: 'FA-2',
                    locationId: 'loc-2',
                    locationName: 'Kantor',
                    purchaseDate: '2027-01-01T00:00:00.000Z',
                }),
            ],
            { locationId: 'loc-1' },
        );

        expect(report.filterOptions.locations.map((l) => l.name)).toEqual([
            'Gudang Utama',
            'Kantor',
        ]);
        expect(report.filterOptions.accounts).toHaveLength(1);
    });
});
