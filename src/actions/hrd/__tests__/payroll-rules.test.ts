import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { DEFAULT_WEEKLY_PAYROLL_POLICY } from '@/services/hrd/weekly-payroll-policy';
import {
    listAttendanceBonusCandidates,
    readWeeklyPayrollSettings,
} from '@/services/hrd/weekly-payroll-policy-reader';
import {
    replaceAttendanceBonusRecipients,
    saveWeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy-writer';
import {
    getWeeklyPayrollRules,
    saveAttendanceBonusRecipients,
    saveWeeklyPayrollRules,
} from '../payroll-rules';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: { marker: 'tenant-db' } }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: vi.fn(),
    requireHrdFinance: vi.fn(),
}));
vi.mock('@/services/hrd/weekly-payroll-policy-reader', () => ({
    listAttendanceBonusCandidates: vi.fn(),
    readWeeklyPayrollSettings: vi.fn(),
}));
vi.mock('@/services/hrd/weekly-payroll-policy-writer', () => ({
    replaceAttendanceBonusRecipients: vi.fn(),
    saveWeeklyPayrollPolicy: vi.fn(),
}));

const sessionFor = (role: string) =>
    ({ user: { id: 'user-' + role, role, roles: [role] } }) as never;
const unauthorized = new BusinessRuleError('Unauthorized');
const candidate = {
    employeeId: 'emp-1',
    code: 'EMP-1',
    name: 'Ali',
    payType: 'DAILY',
    isRecipient: true,
    amount: null,
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readWeeklyPayrollSettings).mockResolvedValue({
        policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
        invalidSections: [],
        lateGraceMinutes: 10,
    });
    vi.mocked(listAttendanceBonusCandidates).mockResolvedValue([
        candidate,
    ] as never);
});

describe('getWeeklyPayrollRules', () => {
    it('refuses without HRD/finance access and reads nothing', async () => {
        vi.mocked(requireHrdFinance).mockRejectedValue(unauthorized);

        const res = await getWeeklyPayrollRules();

        expect(res.success).toBe(false);
        expect(readWeeklyPayrollSettings).not.toHaveBeenCalled();
        expect(listAttendanceBonusCandidates).not.toHaveBeenCalled();
    });

    it.each([
        ['ADMIN', true],
        ['HRD', true],
        ['FINANCE', false],
    ])('returns the rules; %s canEdit=%s', async (role, canEdit) => {
        vi.mocked(requireHrdFinance).mockResolvedValue(sessionFor(role));

        const res = await getWeeklyPayrollRules();

        expect(res).toEqual({
            success: true,
            data: {
                policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
                invalidSections: [],
                lateGraceMinutes: 10,
                candidates: [candidate],
                canEdit,
            },
        });
    });
});

describe('saveWeeklyPayrollRules', () => {
    it('saves nothing when the approver guard refuses (e.g. finance)', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(unauthorized);

        const res = await saveWeeklyPayrollRules(DEFAULT_WEEKLY_PAYROLL_POLICY);

        expect(res.success).toBe(false);
        expect(saveWeeklyPayrollPolicy).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('saves as the session user and refreshes the payroll screens', async () => {
        vi.mocked(requireHrdApprover).mockResolvedValue(sessionFor('HRD'));
        vi.mocked(saveWeeklyPayrollPolicy).mockResolvedValue(
            DEFAULT_WEEKLY_PAYROLL_POLICY,
        );
        const input = { ...DEFAULT_WEEKLY_PAYROLL_POLICY, weekStartDay: 5 };

        const res = await saveWeeklyPayrollRules(input);

        expect(res).toEqual({
            success: true,
            data: { policy: DEFAULT_WEEKLY_PAYROLL_POLICY },
        });
        expect(saveWeeklyPayrollPolicy).toHaveBeenCalledWith(
            { marker: 'tenant-db' },
            input,
            'user-HRD',
        );
        expect(vi.mocked(revalidatePath).mock.calls.map(([path]) => path)).toEqual(
            ['/hrd/payroll', '/hrd/payroll/rules', '/hrd/payroll/slips', '/hrd/bpjs'],
        );
    });

    it('returns the validation failure of the service and refreshes nothing', async () => {
        vi.mocked(requireHrdApprover).mockResolvedValue(sessionFor('ADMIN'));
        vi.mocked(saveWeeklyPayrollPolicy).mockRejectedValue(
            new ValidationError('Aturan gaji mingguan tidak valid', {
                issues: [{ path: 'weekStartDay', message: 'x' }],
            }),
        );

        const res = await saveWeeklyPayrollRules({ weekStartDay: 9 });

        expect(res).toMatchObject({
            success: false,
            error: 'Aturan gaji mingguan tidak valid',
            code: 'VALIDATION_ERROR',
        });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe('saveAttendanceBonusRecipients', () => {
    const input = { recipients: [{ employeeId: 'emp-1', amount: null }] };

    it('saves nothing when the approver guard refuses', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(unauthorized);

        const res = await saveAttendanceBonusRecipients(input);

        expect(res.success).toBe(false);
        expect(replaceAttendanceBonusRecipients).not.toHaveBeenCalled();
    });

    it('replaces the recipients as the session user', async () => {
        vi.mocked(requireHrdApprover).mockResolvedValue(sessionFor('ADMIN'));
        vi.mocked(replaceAttendanceBonusRecipients).mockResolvedValue({
            total: 1,
            added: 1,
            removed: 0,
            changed: 0,
        });

        const res = await saveAttendanceBonusRecipients(input);

        expect(res).toEqual({
            success: true,
            data: { total: 1, added: 1, removed: 0, changed: 0 },
        });
        expect(replaceAttendanceBonusRecipients).toHaveBeenCalledWith(
            { marker: 'tenant-db' },
            input,
            'user-ADMIN',
        );
        expect(revalidatePath).toHaveBeenCalled();
    });
});
