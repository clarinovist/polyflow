import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    listFaceBackfillCandidatesAction,
    saveFaceBackfillBatchAction,
} from '../face-reference-backfill';

const mocks = vi.hoisted(() => ({
    requireHrdApprover: vi.fn(),
    list: vi.fn(),
    save: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({ prisma: { tag: 'db' } }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: () => mocks.requireHrdApprover(),
}));
vi.mock('@/services/hrd/face-reference-backfill-service', () => ({
    listFaceBackfillCandidates: (...args: unknown[]) => mocks.list(...args),
    saveFaceBackfillBatch: (...args: unknown[]) => mocks.save(...args),
}));

const DENIED = 'Unauthorized: Hanya admin atau HRD';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireHrdApprover.mockResolvedValue({ user: { id: 'u1' } });
});

describe('face reference backfill actions', () => {
    it('refuses listing for roles other than ADMIN/HRD and never reads data', async () => {
        mocks.requireHrdApprover.mockRejectedValue(new BusinessRuleError(DENIED));

        const result = await listFaceBackfillCandidatesAction();

        expect(result.success).toBe(false);
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('refuses saving for roles other than ADMIN/HRD and never writes', async () => {
        mocks.requireHrdApprover.mockRejectedValue(new BusinessRuleError(DENIED));

        const result = await saveFaceBackfillBatchAction([{ employeeId: 'e1' }]);

        expect(result.success).toBe(false);
        expect(mocks.save).not.toHaveBeenCalled();
    });

    it('lists candidates for an approver using the tenant db', async () => {
        mocks.list.mockResolvedValue({ candidates: [], employeeCount: 0 });

        const result = await listFaceBackfillCandidatesAction();

        expect(result).toEqual({
            success: true,
            data: { candidates: [], employeeCount: 0 },
        });
        expect(mocks.list).toHaveBeenCalledWith({ tag: 'db' });
    });

    it('forwards the raw items to the service for validation', async () => {
        const items = [{ employeeId: 'e1' }];
        mocks.save.mockResolvedValue({ saved: 0 });

        const result = await saveFaceBackfillBatchAction(items);

        expect(result.success).toBe(true);
        expect(mocks.save).toHaveBeenCalledWith({ tag: 'db' }, items);
    });

    it('returns the service error message as a failed result', async () => {
        mocks.save.mockRejectedValue(new BusinessRuleError('Gagal menyimpan data wajah. Coba lagi.'));

        const result = await saveFaceBackfillBatchAction([]);

        expect(result).toMatchObject({
            success: false,
            error: 'Gagal menyimpan data wajah. Coba lagi.',
        });
    });
});
