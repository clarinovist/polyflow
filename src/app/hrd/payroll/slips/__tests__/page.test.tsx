// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getAllWeeklyPayroll,
    getEmployeeWeeklyPayrollWeek,
} from '@/actions/hrd/payroll';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import WeeklyPayslipsPage from '../page';

vi.mock('@/actions/hrd/payroll', () => ({
    getAllWeeklyPayroll: vi.fn(),
    getEmployeeWeeklyPayrollWeek: vi.fn(),
}));

function day(date: string) {
    return {
        date,
        status: 'PRESENT',
        isLate: false,
        leaveTypes: [],
        actualHours: 8,
        dailyWage: 88000,
        overtimePay: 0,
        pieceEarnings: 0,
        amount: 88000,
    };
}

function payroll(overrides: Record<string, unknown> = {}) {
    return {
        employeeId: 'e-1',
        employeeName: 'Fiktif Satu',
        employeeCode: 'EMP-1',
        payType: 'DAILY',
        weekStart: new Date('2026-12-14T00:00:00.000Z'),
        weekEnd: new Date('2026-12-20T23:59:59.999Z'),
        totalEarnings: 264000,
        attendanceBonus: 50000,
        attendanceBonusStatus: 'EARNED',
        grossPay: 314000,
        roundingAdjustment: 0,
        loanDeduction: 0,
        loans: [],
        bpjsDeduction: 0,
        isBpjsWeek: false,
        netPay: 314000,
        days: [day('2026-12-14'), day('2026-12-15'), day('2026-12-16')],
        ...overrides,
    };
}

const ROWS = [
    payroll(),
    payroll({ employeeId: 'e-2', employeeName: 'Fiktif Dua', employeeCode: 'EMP-2' }),
    payroll({
        employeeId: 'e-3',
        employeeName: 'Fiktif Bulanan',
        employeeCode: 'EMP-3',
        payType: 'MONTHLY',
    }),
];

function weekOf(
    rows: unknown[],
    policy: WeeklyPayrollPolicy = DEFAULT_WEEKLY_PAYROLL_POLICY,
) {
    return {
        success: true,
        data: {
            weekStart: new Date('2026-12-14T00:00:00.000Z'),
            weekEnd: new Date('2026-12-20T23:59:59.999Z'),
            policy,
            rows,
        },
    } as never;
}

function mockWeek(rows: unknown[] = ROWS, policy?: WeeklyPayrollPolicy) {
    vi.mocked(getAllWeeklyPayroll).mockResolvedValue(weekOf(rows, policy));
}

function mockEmployeeWeek(rows: unknown[], policy?: WeeklyPayrollPolicy) {
    vi.mocked(getEmployeeWeeklyPayrollWeek).mockResolvedValue(
        weekOf(rows, policy),
    );
}

async function renderPage(params: Record<string, unknown> = {}) {
    render(
        await WeeklyPayslipsPage({
            searchParams: Promise.resolve(params as never),
        }),
    );
}

const slipNames = () =>
    screen.getAllByRole('article').map((el) => el.getAttribute('aria-label'));

afterEach(cleanup);

describe('WeeklyPayslipsPage', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mockWeek();
    });

    it('prints one slip per weekly-paid employee of the requested week', async () => {
        await renderPage({ date: '2026-12-16' });

        expect(getAllWeeklyPayroll).toHaveBeenCalledWith('2026-12-16');
        expect(slipNames()).toEqual([
            'Slip gaji Fiktif Satu',
            'Slip gaji Fiktif Dua',
        ]);
        expect(
            screen
                .getByRole('link', { name: 'Kembali ke Gaji Mingguan' })
                .getAttribute('href'),
        ).toBe('/hrd/payroll?date=2026-12-16');
    });

    it('loads only the requested employee, not the whole week', async () => {
        mockEmployeeWeek([ROWS[1]]);

        await renderPage({ date: '2026-12-14', employeeId: 'e-2' });

        expect(getEmployeeWeeklyPayrollWeek).toHaveBeenCalledWith(
            'e-2',
            '2026-12-14',
        );
        expect(getAllWeeklyPayroll).not.toHaveBeenCalled();
        expect(slipNames()).toEqual(['Slip gaji Fiktif Dua']);
    });

    it('prints nothing for an employee without a slip that week', async () => {
        mockEmployeeWeek([]);

        await renderPage({ employeeId: 'tidak-ada' });

        expect(screen.queryAllByRole('article')).toHaveLength(0);
        expect(screen.getByText('Tidak ada slip untuk minggu ini.')).toBeTruthy();
    });

    it('prints no slip for a monthly employee', async () => {
        mockEmployeeWeek([ROWS[2]]);

        await renderPage({ employeeId: 'e-3' });

        expect(screen.queryAllByRole('article')).toHaveLength(0);
    });

    it.each([
        ['repeated', ['e-1', 'e-2']],
        ['empty', ''],
        ['oversized', 'x'.repeat(101)],
    ])('prints nothing and loads nothing for a %s employeeId', async (_label, employeeId) => {
        await renderPage({ employeeId });

        expect(getAllWeeklyPayroll).not.toHaveBeenCalled();
        expect(getEmployeeWeeklyPayrollWeek).not.toHaveBeenCalled();
        expect(screen.queryAllByRole('article')).toHaveLength(0);
        expect(screen.getByText('Tidak ada slip untuk minggu ini.')).toBeTruthy();
    });

    it('prints the rounding line of a single slip when the tenant rounds the total', async () => {
        mockEmployeeWeek([ROWS[0]], {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            rounding: { unit: 1000, direction: 'NEAREST' },
        });

        await renderPage({ employeeId: 'e-1' });

        expect(screen.getAllByText('Pembulatan')).toHaveLength(1);
    });

    it('renders an error when the single slip cannot be loaded', async () => {
        vi.mocked(getEmployeeWeeklyPayrollWeek).mockResolvedValue({
            success: false,
            error: 'x',
        } as never);

        await renderPage({ employeeId: 'e-1' });

        expect(screen.getByRole('alert').textContent).toContain(
            'Gagal memuat slip gaji mingguan',
        );
    });

    it('falls back to the current week for an invalid date', async () => {
        await renderPage({ date: 'garbage' });

        expect(getAllWeeklyPayroll).toHaveBeenCalledWith(undefined);
        expect(
            screen
                .getByRole('link', { name: 'Kembali ke Gaji Mingguan' })
                .getAttribute('href'),
        ).toBe('/hrd/payroll');
    });

    it('prints the rounding line when the tenant rounds the total', async () => {
        mockWeek(ROWS, {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            rounding: { unit: 1000, direction: 'NEAREST' },
        });

        await renderPage();

        expect(screen.getAllByText('Pembulatan')).toHaveLength(2);
    });

    it('renders an error when the week cannot be loaded', async () => {
        vi.mocked(getAllWeeklyPayroll).mockResolvedValue({
            success: false,
            error: 'x',
        } as never);

        await renderPage();

        expect(screen.getByRole('alert').textContent).toContain(
            'Gagal memuat slip gaji mingguan',
        );
        expect(screen.queryAllByRole('article')).toHaveLength(0);
    });
});
