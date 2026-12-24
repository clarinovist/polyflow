import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';

const {
    mockRequireAccess,
    mockRequireMutation,
    mockGetMissed,
    mockCatchUp,
    mockRevalidate,
} = vi.hoisted(() => ({
    mockRequireAccess: vi.fn(),
    mockRequireMutation: vi.fn(),
    mockGetMissed: vi.fn(),
    mockCatchUp: vi.fn(),
    mockRevalidate: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/auth/finance-access', () => ({
    requireFinanceAccess: mockRequireAccess,
    requireFinanceMutation: mockRequireMutation,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: {} }));
vi.mock('next/cache', () => ({ revalidatePath: mockRevalidate }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/services/finance/fixed-asset-service', () => ({
    FixedAssetService: {},
}));
vi.mock('@/services/finance/depreciation-catch-up-service', () => ({
    getMissedDepreciation: mockGetMissed,
    catchUpDepreciation: mockCatchUp,
}));

import {
    getMissedDepreciationMonths,
    runDepreciationCatchUp,
} from '../asset-actions';

beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAccess.mockResolvedValue({ user: { id: 'u1' } });
    mockRequireMutation.mockResolvedValue({ user: { id: 'u1' } });
});

describe('getMissedDepreciationMonths', () => {
    it('returns the missed months to a finance reader', async () => {
        const months = [{ year: 2026, month: 9 }];
        mockGetMissed.mockResolvedValue(months);

        const result = await getMissedDepreciationMonths();

        expect(result).toEqual({ success: true, data: months });
        expect(mockRequireMutation).not.toHaveBeenCalled();
    });

    it('does not read anything without finance access', async () => {
        mockRequireAccess.mockRejectedValue(
            new BusinessRuleError('Unauthorized'),
        );

        const result = await getMissedDepreciationMonths();

        expect(result).toMatchObject({ success: false, error: 'Unauthorized' });
        expect(mockGetMissed).not.toHaveBeenCalled();
    });
});

describe('runDepreciationCatchUp', () => {
    it('books from the chosen month as the signed-in user', async () => {
        const booked = { months: [], journalCount: 2, total: 200000 };
        mockCatchUp.mockResolvedValue(booked);

        const result = await runDepreciationCatchUp({ year: 2026, month: 9 });

        expect(result).toEqual({ success: true, data: booked });
        expect(mockCatchUp).toHaveBeenCalledWith(
            { year: 2026, month: 9 },
            'u1',
        );
        expect(mockRevalidate).toHaveBeenCalledWith('/finance/assets');
    });

    it('does not book without mutation rights', async () => {
        mockRequireMutation.mockRejectedValue(
            new BusinessRuleError('Unauthorized'),
        );

        const result = await runDepreciationCatchUp({ year: 2026, month: 9 });

        expect(result).toMatchObject({ success: false, error: 'Unauthorized' });
        expect(mockCatchUp).not.toHaveBeenCalled();
    });

    it.each([
        {},
        { year: 2026 },
        { year: 2026, month: 0 },
        { year: 2026, month: 13 },
        { year: 2026, month: 1.5 },
        { year: 1999, month: 1 },
        { year: '2026', month: '9' },
    ])('rejects invalid input %j', async (input) => {
        const result = await runDepreciationCatchUp(input as never);

        expect(result).toMatchObject({
            success: false,
            code: 'VALIDATION_ERROR',
        });
        expect(mockCatchUp).not.toHaveBeenCalled();
    });

    it('reports a partial failure and still revalidates the page', async () => {
        mockCatchUp.mockRejectedValue(
            new BusinessRuleError('Susulan berhenti di bulan 2026-10'),
        );

        const result = await runDepreciationCatchUp({ year: 2026, month: 9 });

        expect(result).toMatchObject({
            success: false,
            error: 'Susulan berhenti di bulan 2026-10',
        });
        expect(mockRevalidate).toHaveBeenCalledWith('/finance/assets');
    });
});
