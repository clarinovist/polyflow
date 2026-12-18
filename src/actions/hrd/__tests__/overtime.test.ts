import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: { employee: { findMany: vi.fn() } },
}));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: vi.fn(),
    requireHrdFinance: vi.fn(),
}));
vi.mock('@/lib/auth/roles', () => ({ hasAnyRole: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/hrd/overtime-request-service', () => ({
    OvertimeRequestService: {
        list: vi.fn(),
        create: vi.fn(),
        review: vi.fn(),
        cancel: vi.fn(),
    },
}));
vi.mock('@/services/hrd/weekly-payroll-policy-reader', () => ({
    readWeeklyPayrollPolicy: vi.fn(),
}));

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/core/prisma';
import { BusinessRuleError } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import { OvertimeRequestService } from '@/services/hrd/overtime-request-service';
import { readWeeklyPayrollPolicy } from '@/services/hrd/weekly-payroll-policy-reader';
import {
    cancelOvertimeRequest,
    getOvertimeOverview,
    recordOvertime,
    reviewOvertimeRequest,
} from '../overtime';

const session = { user: { id: 'user-hrd', role: 'HRD' } };

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireHrdApprover).mockResolvedValue(session as never);
    vi.mocked(requireHrdFinance).mockResolvedValue(session as never);
    vi.mocked(hasAnyRole).mockReturnValue(true);
});

describe('getOvertimeOverview', () => {
    it('returns requests, employees and the tenant overtime rule', async () => {
        vi.mocked(OvertimeRequestService.list).mockResolvedValue([]);
        vi.mocked(readWeeklyPayrollPolicy).mockResolvedValue({
            policy: {
                overtime: { source: 'MANUAL', manualBasis: 'APPROVED_HOURS' },
            },
            invalidSections: [],
        } as never);
        vi.mocked(prisma.employee.findMany).mockResolvedValue([]);

        const res = await getOvertimeOverview('PENDING');

        expect(res.success).toBe(true);
        expect(res.success && res.data.overtimeSource).toBe('MANUAL');
        expect(res.success && res.data.manualOvertimeBasis).toBe(
            'APPROVED_HOURS',
        );
        expect(OvertimeRequestService.list).toHaveBeenCalledWith(prisma, {
            status: 'PENDING',
            from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        });
    });

    it('ignores an unknown status filter', async () => {
        vi.mocked(OvertimeRequestService.list).mockResolvedValue([]);
        vi.mocked(readWeeklyPayrollPolicy).mockResolvedValue({
            policy: {
                overtime: { source: 'AUTO', manualBasis: 'ATTENDANCE_CAPPED' },
            },
            invalidSections: [],
        } as never);
        vi.mocked(prisma.employee.findMany).mockResolvedValue([]);

        await getOvertimeOverview('DROP TABLE');

        expect(OvertimeRequestService.list).toHaveBeenCalledWith(
            prisma,
            expect.objectContaining({ status: undefined }),
        );
    });
});

describe('recordOvertime', () => {
    it('records as HRD with the signed-in user and whitelisted input', async () => {
        vi.mocked(OvertimeRequestService.create).mockResolvedValue({
            id: 'ot-1',
        } as never);

        const res = await recordOvertime('emp-1', {
            workDate: '2026-11-11',
            hours: 2,
            source: 'KIOSK',
        });

        expect(res).toEqual({ success: true, data: { id: 'ot-1' } });
        expect(OvertimeRequestService.create).toHaveBeenCalledWith(prisma, {
            employeeId: 'emp-1',
            input: { workDate: '2026-11-11', hours: 2, note: undefined },
            source: 'HRD',
            actorUserId: 'user-hrd',
        });
        expect(revalidatePath).toHaveBeenCalledWith('/hrd/payroll');
    });

    it('is refused for users who are not HRD approvers', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(
            new BusinessRuleError('Unauthorized'),
        );

        const res = await recordOvertime('emp-1', {
            workDate: '2026-11-11',
            hours: 2,
        });

        expect(res.success).toBe(false);
        expect(OvertimeRequestService.create).not.toHaveBeenCalled();
    });
});

describe('reviewOvertimeRequest / cancelOvertimeRequest', () => {
    it('passes a valid decision with the reviewer id', async () => {
        vi.mocked(OvertimeRequestService.review).mockResolvedValue({
            id: 'ot-1',
            status: 'APPROVED',
        });

        const res = await reviewOvertimeRequest('ot-1', 'APPROVE', 'oke');

        expect(res.success).toBe(true);
        expect(OvertimeRequestService.review).toHaveBeenCalledWith(prisma, {
            id: 'ot-1',
            decision: 'APPROVE',
            notes: 'oke',
            userId: 'user-hrd',
        });
    });

    it('rejects an unknown decision without touching the service', async () => {
        const res = await reviewOvertimeRequest('ot-1', 'DELETE');

        expect(res.success).toBe(false);
        expect(OvertimeRequestService.review).not.toHaveBeenCalled();
    });

    it('cancels with the reviewer id', async () => {
        vi.mocked(OvertimeRequestService.cancel).mockResolvedValue({
            id: 'ot-1',
            status: 'CANCELLED',
        });

        const res = await cancelOvertimeRequest('ot-1');

        expect(res.success).toBe(true);
        expect(OvertimeRequestService.cancel).toHaveBeenCalledWith(prisma, {
            id: 'ot-1',
            notes: undefined,
            userId: 'user-hrd',
        });
    });

    it('rejects an empty id', async () => {
        const res = await cancelOvertimeRequest('  ');
        expect(res.success).toBe(false);
        expect(OvertimeRequestService.cancel).not.toHaveBeenCalled();
    });
});
