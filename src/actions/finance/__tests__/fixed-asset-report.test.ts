import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';

const { requireFinanceAccess, getReport } = vi.hoisted(() => ({
    requireFinanceAccess: vi.fn(),
    getReport: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: unknown) => fn,
}));

vi.mock('@/lib/auth/finance-access', () => ({ requireFinanceAccess }));

vi.mock('@/services/finance/fixed-asset-report-service', () => ({
    FixedAssetReportService: { getFixedAssetReport: getReport },
}));

import { getFixedAssetReport } from '../fixed-asset-report';

describe('getFixedAssetReport action', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        requireFinanceAccess.mockResolvedValue({ user: { id: 'u1' } });
        getReport.mockResolvedValue({ rowCount: 0 });
    });

    it('denies a role without finance access and never reads data', async () => {
        requireFinanceAccess.mockRejectedValue(
            new BusinessRuleError(
                'Unauthorized: Akses finance hanya untuk admin atau finance.',
            ),
        );

        const result = await getFixedAssetReport({ asOf: '2026-03-15' });

        expect(result).toMatchObject({ success: false });
        expect(getReport).not.toHaveBeenCalled();
    });

    it('passes validated filters with defaults to the service', async () => {
        const result = await getFixedAssetReport({ asOf: '2026-03-15' });

        expect(result.success).toBe(true);
        expect(getReport).toHaveBeenCalledWith({
            asOf: '2026-03-15',
            status: 'ALL',
            locationId: 'ALL',
            accountId: 'ALL',
        });
    });

    it('defaults the as-of date to today in WIB', async () => {
        await getFixedAssetReport();

        const filters = getReport.mock.calls[0][0];
        expect(filters.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('rejects an impossible as-of date without querying', async () => {
        const result = await getFixedAssetReport({ asOf: '2026-02-30' });

        expect(result).toMatchObject({ success: false });
        expect(getReport).not.toHaveBeenCalled();
    });

    it('rejects an unknown status value', async () => {
        const result = await getFixedAssetReport({
            asOf: '2026-03-15',
            status: 'DELETED' as never,
        });

        expect(result).toMatchObject({ success: false });
        expect(getReport).not.toHaveBeenCalled();
    });
});
