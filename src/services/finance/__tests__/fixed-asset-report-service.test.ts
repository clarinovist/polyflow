import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fixedAssetFindMany, groupBy, poFindMany, grFindMany } = vi.hoisted(
    () => ({
        fixedAssetFindMany: vi.fn(),
        groupBy: vi.fn(),
        poFindMany: vi.fn(),
        grFindMany: vi.fn(),
    }),
);

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        fixedAsset: { findMany: fixedAssetFindMany },
        journalLine: { groupBy },
        purchaseOrder: { findMany: poFindMany },
        goodsReceipt: { findMany: grFindMany },
    },
}));

import { getFixedAssetReport } from '../fixed-asset-report-service';

function dbAsset(overrides: Record<string, unknown> = {}) {
    return {
        id: 'fa-1',
        assetCode: 'FA-001',
        name: 'Mesin A',
        category: 'Mesin',
        purchaseDate: new Date('2026-01-10T03:00:00.000Z'),
        purchaseValue: { toString: () => '1200000' },
        scrapValue: { toString: () => '0' },
        usefulLifeMonths: 12,
        status: 'ACTIVE',
        locationId: null,
        location: null,
        assetAccountId: 'acc-1',
        accumulatedDepreciationAccountId: 'acc-2',
        assetAccount: { code: '1210', name: 'Mesin' },
        accumDepreciationAccount: { code: '1290', name: 'Akumulasi' },
        purchaseOrderId: null,
        goodsReceiptId: null,
        ...overrides,
    };
}

const FILTERS = {
    asOf: '2026-03-15',
    status: 'ALL' as const,
    locationId: 'ALL',
    accountId: 'ALL',
};

describe('getFixedAssetReport', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        groupBy.mockResolvedValue([]);
        poFindMany.mockResolvedValue([]);
        grFindMany.mockResolvedValue([]);
    });

    it('reads only POSTED journals up to the end of the as-of WIB day in one groupBy', async () => {
        fixedAssetFindMany.mockResolvedValue([dbAsset()]);

        await getFixedAssetReport(FILTERS);

        expect(groupBy).toHaveBeenCalledTimes(1);
        const args = groupBy.mock.calls[0][0];
        expect(args.by).toEqual(['accountId']);
        expect(args.where.accountId.in.sort()).toEqual(['acc-1', 'acc-2']);
        expect(args.where.journalEntry.status).toBe('POSTED');
        expect(args.where.journalEntry.entryDate.lte.toISOString()).toBe(
            '2026-03-15T16:59:59.999Z',
        );
    });

    it('resolves PO and GR numbers with one lookup each, not per asset', async () => {
        fixedAssetFindMany.mockResolvedValue([
            dbAsset({ purchaseOrderId: 'po-1', goodsReceiptId: 'gr-1' }),
            dbAsset({
                id: 'fa-2',
                assetCode: 'FA-002',
                purchaseOrderId: 'po-1',
                goodsReceiptId: 'gr-1',
            }),
        ]);
        poFindMany.mockResolvedValue([{ id: 'po-1', orderNumber: 'PO-001' }]);
        grFindMany.mockResolvedValue([{ id: 'gr-1', receiptNumber: 'GR-001' }]);

        const report = await getFixedAssetReport(FILTERS);

        expect(poFindMany).toHaveBeenCalledTimes(1);
        expect(grFindMany).toHaveBeenCalledTimes(1);
        expect(report.groups[0].rows.map((r) => r.source)).toEqual([
            'PO-001 / GR-001',
            'PO-001 / GR-001',
        ]);
    });

    it('converts GL sums to numbers and builds the reconciliation', async () => {
        fixedAssetFindMany.mockResolvedValue([dbAsset()]);
        groupBy.mockResolvedValue([
            { accountId: 'acc-1', _sum: { debit: '1200000', credit: null } },
            { accountId: 'acc-2', _sum: { debit: null, credit: '300000' } },
        ]);

        const report = await getFixedAssetReport(FILTERS);

        expect(report.reconciliation.assetAccounts[0].difference).toBe(0);
        expect(report.reconciliation.accumulatedAccounts[0]).toMatchObject({
            cardTotal: 300000,
            glBalance: 300000,
            difference: 0,
        });
    });

    it('skips the GL query when there are no assets', async () => {
        fixedAssetFindMany.mockResolvedValue([]);

        const report = await getFixedAssetReport(FILTERS);

        expect(groupBy).not.toHaveBeenCalled();
        expect(poFindMany).not.toHaveBeenCalled();
        expect(report.rowCount).toBe(0);
    });
});
