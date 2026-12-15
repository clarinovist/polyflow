import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    getEmployeeWeeklyPayroll,
    getEmployeeWeeklyPayrollWeek,
    getAllWeeklyPayroll,
} from '../payroll';
import { requireHrdFinance } from '@/lib/auth/hrd-access';
import { PayrollService } from '@/services/hrd/payroll-service';
import { BusinessRuleError } from '@/lib/errors/errors';
import { startOfWeek } from '@/services/hrd/week-range';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: any) => fn,
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {},
}));

vi.mock('@/lib/auth/hrd-access', () => ({
    requireHrdFinance: vi.fn(),
}));

vi.mock('@/services/hrd/payroll-service', () => ({
    PayrollService: {
        getWeeklyPayrollByDate: vi.fn(),
        getWeeklyPayrollWeekForEmployee: vi.fn(),
        getAllWeeklyPayrollByDate: vi.fn(),
    },
}));

describe('payroll action — HRD/Finance gate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('getEmployeeWeeklyPayroll', () => {
        it('returns a failure response when requireHrdFinance rejects', async () => {
            vi.mocked(requireHrdFinance).mockRejectedValue(
                new BusinessRuleError('Unauthorized'),
            );

            const res = await getEmployeeWeeklyPayroll('emp-1');

            expect(res.success).toBe(false);
            expect(
                PayrollService.getWeeklyPayrollByDate,
            ).not.toHaveBeenCalled();
        });

        it('calls PayrollService when requireHrdFinance resolves', async () => {
            vi.mocked(requireHrdFinance).mockResolvedValue({
                user: { id: 'hrd-1', role: 'HRD' },
            } as any);
            vi.mocked(PayrollService.getWeeklyPayrollByDate).mockResolvedValue({
                total: 0,
            } as any);

            const res = await getEmployeeWeeklyPayroll('emp-1');

            expect(res.success).toBe(true);
            expect(PayrollService.getWeeklyPayrollByDate).toHaveBeenCalled();
        });
    });

    describe('getEmployeeWeeklyPayrollWeek', () => {
        it('returns a failure response when requireHrdFinance rejects', async () => {
            vi.mocked(requireHrdFinance).mockRejectedValue(
                new BusinessRuleError('Unauthorized'),
            );

            const res = await getEmployeeWeeklyPayrollWeek('emp-1');

            expect(res.success).toBe(false);
            expect(
                PayrollService.getWeeklyPayrollWeekForEmployee,
            ).not.toHaveBeenCalled();
        });

        it('asks the service for that one employee and the requested week', async () => {
            vi.mocked(requireHrdFinance).mockResolvedValue({
                user: { id: 'finance-1', role: 'FINANCE' },
            } as any);
            vi.mocked(
                PayrollService.getWeeklyPayrollWeekForEmployee,
            ).mockResolvedValue({ rows: [] } as any);

            const res = await getEmployeeWeeklyPayrollWeek(
                'emp-1',
                '2026-07-15',
            );

            expect(res).toEqual({ success: true, data: { rows: [] } });
            const [, employeeId, dateInWeek] = vi.mocked(
                PayrollService.getWeeklyPayrollWeekForEmployee,
            ).mock.calls[0];
            expect(employeeId).toBe('emp-1');
            expect((dateInWeek as Date).toISOString().slice(0, 10)).toBe(
                '2026-07-15',
            );
            expect(PayrollService.getAllWeeklyPayrollByDate).not.toHaveBeenCalled();
        });

        it('hides the cause when the service fails', async () => {
            vi.mocked(requireHrdFinance).mockResolvedValue({
                user: { id: 'hrd-1', role: 'HRD' },
            } as any);
            vi.mocked(
                PayrollService.getWeeklyPayrollWeekForEmployee,
            ).mockRejectedValue(new Error('connection string leaked'));

            const res = await getEmployeeWeeklyPayrollWeek('emp-1');

            expect(res).toMatchObject({
                success: false,
                error: 'Gagal memuat slip gaji mingguan',
            });
        });
    });

    describe('expired session', () => {
        const loginRedirect = Object.assign(new Error('NEXT_REDIRECT'), {
            digest: 'NEXT_REDIRECT;replace;/login;307;',
        });

        it.each([
            ['getEmployeeWeeklyPayroll', () => getEmployeeWeeklyPayroll('emp-1')],
            [
                'getEmployeeWeeklyPayrollWeek',
                () => getEmployeeWeeklyPayrollWeek('emp-1'),
            ],
            ['getAllWeeklyPayroll', () => getAllWeeklyPayroll()],
        ])('%s lets the login redirect through instead of reporting a failure', async (_name, call) => {
            vi.mocked(requireHrdFinance).mockRejectedValue(loginRedirect);

            await expect(call()).rejects.toBe(loginRedirect);
        });
    });

    describe('getAllWeeklyPayroll', () => {
        it('returns a failure response when requireHrdFinance rejects', async () => {
            vi.mocked(requireHrdFinance).mockRejectedValue(
                new BusinessRuleError('Unauthorized'),
            );

            const res = await getAllWeeklyPayroll();

            expect(res.success).toBe(false);
            expect(
                PayrollService.getAllWeeklyPayrollByDate,
            ).not.toHaveBeenCalled();
        });

        it('calls PayrollService when requireHrdFinance resolves', async () => {
            vi.mocked(requireHrdFinance).mockResolvedValue({
                user: { id: 'finance-1', role: 'FINANCE' },
            } as any);
            vi.mocked(
                PayrollService.getAllWeeklyPayrollByDate,
            ).mockResolvedValue({ rows: [] } as any);

            const res = await getAllWeeklyPayroll();

            expect(res.success).toBe(true);
            expect(
                PayrollService.getAllWeeklyPayrollByDate,
            ).toHaveBeenCalled();
        });
    });
});

describe('payroll action — default week is the WIB current week', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.mocked(requireHrdFinance).mockResolvedValue({
            user: { id: 'hrd-1', role: 'HRD' },
        } as any);
        vi.mocked(PayrollService.getWeeklyPayrollByDate).mockResolvedValue({} as any);
        vi.mocked(PayrollService.getAllWeeklyPayrollByDate).mockResolvedValue({ rows: [] } as any);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    // The action hands the service a date; the service derives the pay week from the
    // tenant rules. Under the default (Monday) rule that date must fall in this week.
    function weekStartKeyOfAllCall(): string {
        const [, dateInWeek] = vi.mocked(PayrollService.getAllWeeklyPayrollByDate).mock.calls[0];
        return startOfWeek(dateInWeek as Date).toISOString().slice(0, 10);
    }

    it.each([
        ['Monday 05:00 WIB (Sunday 22:00Z)', '2026-07-13', '2026-07-12T22:00:00.000Z'],
        ['Monday 08:00 WIB', '2026-07-13', '2026-07-13T01:00:00.000Z'],
        ['Sunday 23:30 WIB', '2026-07-13', '2026-07-19T16:30:00.000Z'],
    ])('getAllWeeklyPayroll without date at %s starts on %s', async (_label, expected, now) => {
        vi.setSystemTime(new Date(now));

        await getAllWeeklyPayroll();

        expect(weekStartKeyOfAllCall()).toBe(expected);
    });

    it('getEmployeeWeeklyPayroll without date at Monday 05:00 WIB uses the week starting that Monday', async () => {
        vi.setSystemTime(new Date('2026-07-12T22:00:00.000Z'));

        await getEmployeeWeeklyPayroll('emp-1');

        const [, , dateInWeek] = vi.mocked(PayrollService.getWeeklyPayrollByDate).mock.calls[0];
        expect((dateInWeek as Date).toISOString().slice(0, 10)).toBe('2026-07-13');
    });

    it('explicit date is unchanged', async () => {
        vi.setSystemTime(new Date('2026-07-12T22:00:00.000Z'));

        await getAllWeeklyPayroll('2026-07-01');

        const [, dateInWeek] = vi.mocked(PayrollService.getAllWeeklyPayrollByDate).mock.calls[0];
        expect((dateInWeek as Date).toISOString().slice(0, 10)).toBe('2026-07-01');
        expect(weekStartKeyOfAllCall()).toBe('2026-06-29');
    });

    it('an unparseable date falls back to today (WIB) instead of failing', async () => {
        vi.setSystemTime(new Date('2026-07-12T22:00:00.000Z'));

        const res = await getAllWeeklyPayroll('garbage');

        const [, dateInWeek] = vi.mocked(PayrollService.getAllWeeklyPayrollByDate).mock.calls[0];
        expect(res.success).toBe(true);
        expect((dateInWeek as Date).toISOString().slice(0, 10)).toBe('2026-07-13');
    });
});
