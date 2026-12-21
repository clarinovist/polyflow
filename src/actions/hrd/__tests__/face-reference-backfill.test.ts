import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';
import { runFaceBackfillChunkAction } from '../face-reference-backfill';

const mocks = vi.hoisted(() => ({
    requireHrdApprover: vi.fn(),
    capture: vi.fn(),
    runChunk: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: () => mocks.requireHrdApprover(),
}));
vi.mock('@/services/hrd/server-face-jobs', () => ({
    captureFaceJobContext: () => mocks.capture(),
}));
vi.mock('@/services/hrd/server-face-deps', () => ({
    defaultFaceServerDeps: { tag: 'deps' },
}));
vi.mock('@/services/hrd/server-face-reference-service', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/hrd/server-face-reference-service')
    >()),
    runServerFaceBackfillChunk: (...args: unknown[]) => mocks.runChunk(...args),
}));

const DENIED = 'Unauthorized: Hanya admin atau HRD';
const CONTEXT = { db: { tag: 'db' }, tenantKey: 't1', tenantPrefix: 'acme' };
const CHUNK = {
    report: {},
    processedPhotos: 3,
    remainingPhotos: 0,
    nextCursor: null,
    isDone: true,
    isPartial: false,
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireHrdApprover.mockResolvedValue({ user: { id: 'u1' } });
    mocks.capture.mockResolvedValue(CONTEXT);
    mocks.runChunk.mockResolvedValue(CHUNK);
});

describe('runFaceBackfillChunkAction', () => {
    it('refuses roles other than ADMIN/HRD and never touches photos or data', async () => {
        mocks.requireHrdApprover.mockRejectedValue(new BusinessRuleError(DENIED));

        const result = await runFaceBackfillChunkAction();

        expect(result.success).toBe(false);
        expect(mocks.capture).not.toHaveBeenCalled();
        expect(mocks.runChunk).not.toHaveBeenCalled();
    });

    it('runs a chunk from the start with the captured tenant context', async () => {
        const result = await runFaceBackfillChunkAction();

        expect(result).toEqual({ success: true, data: CHUNK });
        expect(mocks.runChunk).toHaveBeenCalledWith(
            { tag: 'deps' },
            { ...CONTEXT, cursor: null },
        );
    });

    it('forwards a valid cursor', async () => {
        const cursor = { employeeName: 'Budi', employeeId: 'e1' };

        await runFaceBackfillChunkAction(cursor);

        expect(mocks.runChunk).toHaveBeenCalledWith(
            { tag: 'deps' },
            { ...CONTEXT, cursor },
        );
    });

    it('rejects a malformed cursor before running anything', async () => {
        const result = await runFaceBackfillChunkAction({ employeeName: 5 });

        expect(result).toMatchObject({
            success: false,
            error: 'Penanda lanjutan tidak valid',
        });
        expect(mocks.runChunk).not.toHaveBeenCalled();
    });

    it('returns the service error message as a failed result', async () => {
        mocks.runChunk.mockRejectedValue(
            new BusinessRuleError('Gagal menyimpan data wajah. Coba lagi.'),
        );

        const result = await runFaceBackfillChunkAction();

        expect(result).toMatchObject({
            success: false,
            error: 'Gagal menyimpan data wajah. Coba lagi.',
        });
    });
});
