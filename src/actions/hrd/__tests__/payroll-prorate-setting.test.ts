import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';
import {
    getProrateNewEmployeeSetting,
    updateProrateNewEmployeeSetting,
} from '../payroll-monthly';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { BusinessRuleError } from '@/lib/errors/errors';
import { readProrateNewEmployee } from '@/services/hrd/payroll-prorate-setting-reader';
import { saveProrateNewEmployee } from '@/services/hrd/payroll-prorate-setting-writer';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({ prisma: { marker: 'root-prisma' } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: vi.fn(),
    requireHrdFinance: vi.fn(),
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/services/hrd/payroll-monthly-service', () => ({
    EmployeeLoanService: {},
    EmployeeAllowanceService: {},
    PayrollMonthlyService: {},
}));
vi.mock('@/services/hrd/payroll-prorate-setting-reader', () => ({
    readProrateNewEmployee: vi.fn(),
}));
vi.mock('@/services/hrd/payroll-prorate-setting-writer', () => ({
    saveProrateNewEmployee: vi.fn(),
}));

const session = (role: string) => ({ user: { id: 'user-1', role } });
const DENIED = new BusinessRuleError('Unauthorized: tidak boleh');

beforeEach(() => vi.resetAllMocks());

describe('getProrateNewEmployeeSetting', () => {
    it.each([
        ['HRD', true],
        ['ADMIN', true],
        ['FINANCE', false],
    ])('returns the value for %s with canEdit=%s', async (role, canEdit) => {
        vi.mocked(requireHrdFinance).mockResolvedValue(session(role) as never);
        vi.mocked(readProrateNewEmployee).mockResolvedValue(false);

        const res = await getProrateNewEmployeeSetting();

        expect(res).toEqual({
            success: true,
            data: { isEnabled: false, canEdit },
        });
    });

    it('does not read anything without HRD finance access', async () => {
        vi.mocked(requireHrdFinance).mockRejectedValue(DENIED);

        const res = await getProrateNewEmployeeSetting();

        expect(res.success).toBe(false);
        expect(readProrateNewEmployee).not.toHaveBeenCalled();
    });
});

describe('updateProrateNewEmployeeSetting', () => {
    it('saves with the session user and revalidates the page', async () => {
        vi.mocked(requireHrdApprover).mockResolvedValue(session('HRD') as never);
        vi.mocked(saveProrateNewEmployee).mockResolvedValue(false);

        const res = await updateProrateNewEmployeeSetting({ isEnabled: false });

        expect(res).toEqual({ success: true, data: { isEnabled: false } });
        expect(saveProrateNewEmployee).toHaveBeenCalledWith(
            { marker: 'root-prisma' },
            { isEnabled: false },
            'user-1',
        );
        expect(revalidatePath).toHaveBeenCalledWith('/hrd/payroll-monthly');
    });

    it('requires an approver: nothing is saved when denied', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(DENIED);

        const res = await updateProrateNewEmployeeSetting({ isEnabled: false });

        expect(res.success).toBe(false);
        expect(saveProrateNewEmployee).not.toHaveBeenCalled();
    });

    it('passes a validation failure back as a failed result', async () => {
        const actual = await vi.importActual<
            typeof import('@/services/hrd/payroll-prorate-setting-writer')
        >('@/services/hrd/payroll-prorate-setting-writer');
        vi.mocked(requireHrdApprover).mockResolvedValue(session('HRD') as never);
        vi.mocked(saveProrateNewEmployee).mockImplementation(
            actual.saveProrateNewEmployee,
        );

        const res = await updateProrateNewEmployeeSetting({ isEnabled: 'no' });

        expect(res).toMatchObject({
            success: false,
            code: 'VALIDATION_ERROR',
        });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});
