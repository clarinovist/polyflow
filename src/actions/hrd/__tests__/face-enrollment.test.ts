import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    deleteHrdFacePhotoAction,
    listFaceEnrollmentAction,
} from '../face-enrollment';

const mocks = vi.hoisted(() => ({
    requireHrdApprover: vi.fn(),
    capture: vi.fn(),
    list: vi.fn(),
    remove: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: () => mocks.requireHrdApprover(),
}));
vi.mock('@/services/hrd/server-face-jobs', () => ({
    captureFaceJobContext: () => mocks.capture(),
}));
vi.mock('@/services/hrd/face-enrollment-deps', () => ({
    defaultFaceEnrollmentDeps: { tag: 'deps' },
}));
vi.mock('@/services/hrd/face-enrollment-service', () => ({
    listFaceEnrollment: (...args: unknown[]) => mocks.list(...args),
    deleteHrdFacePhoto: (...args: unknown[]) => mocks.remove(...args),
}));

const CONTEXT = { db: { tag: 'db' }, tenantKey: 't1', tenantPrefix: 'acme' };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireHrdApprover.mockResolvedValue({ user: { id: 'u1' } });
    mocks.capture.mockResolvedValue(CONTEXT);
    mocks.list.mockResolvedValue([]);
    mocks.remove.mockResolvedValue(undefined);
});

describe('face enrollment actions', () => {
    it.each([
        ['list', () => listFaceEnrollmentAction()],
        ['delete', () => deleteHrdFacePhotoAction('p1')],
    ])('%s refuses roles other than ADMIN/HRD', async (_label, run) => {
        mocks.requireHrdApprover.mockRejectedValue(
            new BusinessRuleError('Unauthorized'),
        );

        const result = await run();

        expect(result.success).toBe(false);
        expect(mocks.capture).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
        expect(mocks.remove).not.toHaveBeenCalled();
    });

    it('lists from the tenant database of the request', async () => {
        const result = await listFaceEnrollmentAction();

        expect(result).toEqual({ success: true, data: [] });
        expect(mocks.list).toHaveBeenCalledWith(CONTEXT.db);
    });

    it('deletes with the captured tenant context and the session user', async () => {
        const result = await deleteHrdFacePhotoAction('p1');

        expect(result).toEqual({ success: true, data: { deleted: true } });
        expect(mocks.remove).toHaveBeenCalledWith({ tag: 'deps' }, CONTEXT, {
            photoId: 'p1',
            userId: 'u1',
        });
    });

    it.each([undefined, 5, '', '../x', 'a'.repeat(65)])(
        'rejects the photo id %j before touching anything',
        async (photoId) => {
            const result = await deleteHrdFacePhotoAction(photoId);

            expect(result.success).toBe(false);
            expect(mocks.remove).not.toHaveBeenCalled();
        },
    );
});
