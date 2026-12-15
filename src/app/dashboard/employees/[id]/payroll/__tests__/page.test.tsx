// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEmployeeById } from '@/actions/admin/employees';
import { getEmployeeWeeklyPayroll } from '@/actions/hrd/payroll';
import EmployeePayrollPage from '../page';

vi.mock('@/actions/admin/employees', () => ({ getEmployeeById: vi.fn() }));
vi.mock('@/actions/hrd/payroll', () => ({
    getEmployeeWeeklyPayroll: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn() }));

function weekly(overrides: Record<string, unknown> = {}) {
    return {
        employeeId: 'e-1',
        payType: 'DAILY',
        weekStart: new Date('2026-12-12T00:00:00.000Z'),
        weekEnd: new Date('2026-12-18T23:59:59.999Z'),
        daysWorked: 3,
        daysAbsent: 0,
        totalActualHours: 24,
        totalOvertimeHours: 0,
        totalDailyEarnings: 264000,
        totalOvertimeEarnings: 0,
        totalPieceEarnings: 0,
        totalKgPaid: 0,
        totalKgUnpaid: 0,
        totalEarnings: 264000,
        attendanceBonus: 0,
        attendanceBonusStatus: 'DISABLED',
        grossPay: 264000,
        roundingAdjustment: 0,
        loanDeduction: 0,
        loans: [],
        bpjsDeduction: 0,
        isBpjsWeek: false,
        netPay: 264000,
        records: [],
        pieceLines: [],
        exceptions: [],
        ...overrides,
    };
}

async function renderPage(
    data: Record<string, unknown>,
    searchParams: Record<string, unknown> = {},
) {
    vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
        success: true,
        data,
    } as never);
    render(
        await EmployeePayrollPage({
            params: Promise.resolve({ id: 'e-1' }),
            searchParams: Promise.resolve(searchParams as never),
        }),
    );
}

const weekLinks = () =>
    screen
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.includes('?week='));

const cardOf = (title: string) => screen.getByText(title).parentElement!;

afterEach(cleanup);

describe('EmployeePayrollPage weekly rules', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(getEmployeeById).mockResolvedValue({
            success: true,
            data: { id: 'e-1', name: 'Fiktif Satu', code: 'EMP-1' },
        } as never);
    });

    it('keeps the total equal to the work earnings under the default rules', async () => {
        await renderPage(weekly());

        expect(cardOf('Total Gaji').textContent).toContain('264.000');
        expect(screen.queryByText('Premi Hadir')).toBeNull();
        expect(screen.queryByText('Pembulatan')).toBeNull();
        expect(screen.getByText('12 Des 2026 — 18 Des 2026')).toBeTruthy();
    });

    it('asks for the current pay week when no week is given', async () => {
        await renderPage(weekly());

        expect(getEmployeeWeeklyPayroll).toHaveBeenCalledWith('e-1', undefined);
    });

    it('passes a valid week parameter on as a date', async () => {
        await renderPage(weekly(), { week: '2026-12-15' });

        const [, dateInWeek] = vi.mocked(getEmployeeWeeklyPayroll).mock
            .calls[0];
        expect((dateInWeek as Date).toISOString()).toBe(
            '2026-12-15T00:00:00.000Z',
        );
    });

    it.each([['garbage'], ['2026-13-45'], [['2026-12-01', '2026-12-08']]])(
        'shows the current pay week instead of failing for week=%j',
        async (week) => {
            await renderPage(weekly(), { week });

            expect(getEmployeeWeeklyPayroll).toHaveBeenCalledWith(
                'e-1',
                undefined,
            );
            expect(screen.getByText('12 Des 2026 — 18 Des 2026')).toBeTruthy();
        },
    );

    it('links to the pay weeks before and after the one shown', async () => {
        await renderPage(weekly());

        expect(weekLinks()).toEqual([
            '/dashboard/employees/e-1/payroll?week=2026-12-05',
            '/dashboard/employees/e-1/payroll?week=2026-12-19',
        ]);
    });

    it('adds premi hadir and rounding into the total', async () => {
        await renderPage(
            weekly({
                totalDailyEarnings: 263600,
                totalEarnings: 263600,
                attendanceBonus: 50000,
                attendanceBonusStatus: 'EARNED',
                roundingAdjustment: 400,
                grossPay: 314000,
                netPay: 314000,
            }),
        );

        expect(cardOf('Premi Hadir').textContent).toContain('50.000');
        expect(cardOf('Pembulatan').textContent).toMatch(/\+Rp\s400/);
        expect(cardOf('Total Gaji').textContent).toContain('314.000');
    });
});
