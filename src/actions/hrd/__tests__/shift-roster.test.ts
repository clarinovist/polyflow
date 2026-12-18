import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: { tag: 'prisma' } }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: vi.fn(),
    requireHrdFinance: vi.fn(),
}));
vi.mock('@/lib/auth/roles', () => ({ hasAnyRole: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/hrd/shift-roster-service', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/hrd/shift-roster-service')
    >()),
    loadShiftRoster: vi.fn(),
    previewShiftRoster: vi.fn(),
    saveShiftRoster: vi.fn(),
}));

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/core/prisma';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import { AuthorizationError, BusinessRuleError } from '@/lib/errors/errors';
import {
    loadShiftRoster,
    previewShiftRoster as previewShiftRosterService,
    saveShiftRoster,
} from '@/services/hrd/shift-roster-service';
import {
    getShiftRoster,
    previewShiftRoster,
    saveShiftRosterAction,
} from '../shift-roster';

const session = { user: { id: 'user-hrd', role: 'HRD' } };
const roster = {
    shifts: [{ id: 's-1', name: 'Pagi', startTime: '07:00', endTime: '15:00' }],
    employees: [],
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireHrdApprover).mockResolvedValue(session as never);
    vi.mocked(requireHrdFinance).mockResolvedValue(session as never);
    vi.mocked(hasAnyRole).mockReturnValue(true);
    vi.mocked(loadShiftRoster).mockResolvedValue(roster);
});

describe('getShiftRoster', () => {
    it('loads the roster for the period and tells whether the user may edit', async () => {
        const res = await getShiftRoster('2026-12-21', '2026-12-27');

        expect(res).toEqual({
            success: true,
            data: { ...roster, canEdit: true },
        });
        expect(loadShiftRoster).toHaveBeenCalledWith(
            prisma,
            new Date('2026-12-21T00:00:00.000Z'),
            new Date('2026-12-27T00:00:00.000Z'),
        );
        expect(hasAnyRole).toHaveBeenCalledWith(session.user, ['ADMIN', 'HRD']);
    });

    it('is read-only for finance', async () => {
        vi.mocked(hasAnyRole).mockReturnValue(false);

        const res = await getShiftRoster('2026-12-21', '2026-12-27');

        expect(res.success && res.data.canEdit).toBe(false);
    });

    it('is blocked for users outside HRD/finance without touching the database', async () => {
        vi.mocked(requireHrdFinance).mockRejectedValue(new AuthorizationError('Tidak berhak'));

        const res = await getShiftRoster('2026-12-21', '2026-12-27');

        expect(res.success).toBe(false);
        expect(loadShiftRoster).not.toHaveBeenCalled();
    });

    it.each([
        ['2026-02-30', '2026-03-05'],
        ['2026-12-27', '2026-12-21'],
    ])('returns a friendly error for the invalid period %s / %s', async (from, to) => {
        const res = await getShiftRoster(from, to);

        expect(res.success).toBe(false);
        expect(!res.success && res.code).toBe('VALIDATION_ERROR');
        expect(loadShiftRoster).not.toHaveBeenCalled();
    });
});

describe('saveShiftRosterAction', () => {
    const input = {
        from: '2026-12-21',
        to: '2026-12-27',
        groups: [{ workShiftId: 's-1', employeeIds: ['e-1'] }],
    };
    const saved = {
        total: 1,
        created: 1,
        updated: 0,
        removed: 0,
        removedOtherPeriod: 0,
        moved: 0,
    };

    it('saves with the approver as actor and refreshes the affected pages', async () => {
        vi.mocked(saveShiftRoster).mockResolvedValue(saved);

        const res = await saveShiftRosterAction(input);

        expect(res).toEqual({ success: true, data: saved });
        expect(saveShiftRoster).toHaveBeenCalledWith(prisma, input, 'user-hrd');
        expect(revalidatePath).toHaveBeenCalledWith('/hrd/shifts');
        expect(revalidatePath).toHaveBeenCalledWith('/hrd/attendance');
    });

    it('is blocked for a user who may not approve, with no write and no revalidation', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(new AuthorizationError('Tidak berhak'));

        const res = await saveShiftRosterAction(input);

        expect(res.success).toBe(false);
        expect(saveShiftRoster).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('passes a service rejection on to the caller without revalidating', async () => {
        vi.mocked(saveShiftRoster).mockRejectedValue(
            new BusinessRuleError('Shift nonaktif'),
        );

        const res = await saveShiftRosterAction(input);

        expect(res.success).toBe(false);
        expect(!res.success && res.error).toBe('Shift nonaktif');
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe('previewShiftRoster', () => {
    const input = {
        from: '2026-12-21',
        to: '2026-12-27',
        groups: [{ workShiftId: 's-1', employeeIds: ['e-1'] }],
    };
    const preview = {
        impacts: [],
        removedCount: 0,
        shortenedCount: 0,
        hiddenCount: 0,
    };

    it('returns the preview for the same input the save takes, with the approver guard', async () => {
        vi.mocked(previewShiftRosterService).mockResolvedValue(preview);

        const res = await previewShiftRoster(input);

        expect(res).toEqual({ success: true, data: preview });
        expect(requireHrdApprover).toHaveBeenCalledTimes(1);
        expect(previewShiftRosterService).toHaveBeenCalledWith(prisma, input);
    });

    it('never writes: no save, no audit path, no revalidation', async () => {
        vi.mocked(previewShiftRosterService).mockResolvedValue(preview);

        await previewShiftRoster(input);

        expect(saveShiftRoster).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('is blocked for a user who may not approve, without reading anything', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(new AuthorizationError('Tidak berhak'));

        const res = await previewShiftRoster(input);

        expect(res.success).toBe(false);
        expect(previewShiftRosterService).not.toHaveBeenCalled();
        expect(saveShiftRoster).not.toHaveBeenCalled();
    });

    it('passes a service rejection on to the caller', async () => {
        vi.mocked(previewShiftRosterService).mockRejectedValue(
            new BusinessRuleError('Shift nonaktif'),
        );

        const res = await previewShiftRoster(input);

        expect(res.success).toBe(false);
        expect(!res.success && res.error).toBe('Shift nonaktif');
    });
});
