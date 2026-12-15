import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { BusinessRuleError } from '@/lib/errors/errors';
import { countActiveLoansOfInactiveEmployees } from '@/services/hrd/weekly-loan-deduction-reader';
import { saveWeeklyLoanDeductions } from '@/services/hrd/weekly-loan-deduction-writer';
import {
    getWeeklyLoanDeductionAccess,
    recordWeeklyLoanDeductions,
} from '../weekly-loan-deductions';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: { id: 'tenant-db' } }));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdApprover: vi.fn(),
    requireHrdFinance: vi.fn(),
}));
vi.mock('@/services/hrd/weekly-loan-deduction-reader', () => ({
    countActiveLoansOfInactiveEmployees: vi.fn(),
}));
vi.mock('@/services/hrd/weekly-loan-deduction-writer', () => ({
    saveWeeklyLoanDeductions: vi.fn(),
}));

const session = (role: string) =>
    ({ user: { id: 'user-1', role, roles: [role] } }) as never;

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(countActiveLoansOfInactiveEmployees).mockResolvedValue(2);
    vi.mocked(saveWeeklyLoanDeductions).mockResolvedValue({ changed: 1 });
});

describe('getWeeklyLoanDeductionAccess', () => {
    it.each([
        ['HRD', true],
        ['ADMIN', true],
        ['FINANCE', false],
    ])('%s canEdit = %s', async (role, canEdit) => {
        vi.mocked(requireHrdFinance).mockResolvedValue(session(role));

        expect(await getWeeklyLoanDeductionAccess()).toMatchObject({
            success: true,
            data: { canEdit, inactiveLoanCount: 2 },
        });
    });
});

describe('recordWeeklyLoanDeductions', () => {
    it('writes as the signed-in approver and refreshes the kasbon screens', async () => {
        vi.mocked(requireHrdApprover).mockResolvedValue(session('HRD'));
        const input = { weekStart: '2026-12-14', items: [] };

        const res = await recordWeeklyLoanDeductions(input);

        expect(res).toMatchObject({ success: true, data: { changed: 1 } });
        expect(saveWeeklyLoanDeductions).toHaveBeenCalledWith(
            { id: 'tenant-db' },
            input,
            'user-1',
        );
        expect(vi.mocked(revalidatePath).mock.calls.flat()).toEqual(
            expect.arrayContaining(['/hrd/payroll', '/hrd/loans', '/my/gaji']),
        );
    });

    it('never reaches the service without approver access', async () => {
        vi.mocked(requireHrdApprover).mockRejectedValue(
            new BusinessRuleError('Tidak berwenang'),
        );

        expect(await recordWeeklyLoanDeductions({})).toMatchObject({
            success: false,
        });
        expect(saveWeeklyLoanDeductions).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});
