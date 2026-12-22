// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getMyLoansAndBpjs,
    getMyPayslips,
    getMyWeeklyPayroll,
} from '@/actions/employee/self';
import { requireEmployeeSession } from '@/lib/auth/employee-session';
import MyGajiPage from '../page';

vi.mock('@/lib/auth/employee-session', () => ({
    requireEmployeeSession: vi.fn(),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/actions/employee/self', () => ({
    getMyWeeklyPayroll: vi.fn(),
    getMyPayslips: vi.fn(),
    getMyLoansAndBpjs: vi.fn(),
}));

function weekly(overrides: Record<string, unknown> = {}) {
    return {
        weekStart: new Date('2026-12-12T00:00:00.000Z'),
        weekEnd: new Date('2026-12-18T23:59:59.999Z'),
        daysWorked: 3,
        totalActualHours: 24,
        totalKgPaid: 0,
        totalKgUnpaid: 0,
        totalDailyEarnings: 264000,
        totalOvertimeEarnings: 0,
        totalPieceEarnings: 0,
        totalEarnings: 264000,
        attendanceBonus: 0,
        attendanceBonusStatus: 'DISABLED',
        grossPay: 264000,
        roundingAdjustment: 0,
        loanDeduction: 0,
        bpjsDeduction: 0,
        netPay: 264000,
        ...overrides,
    };
}

async function renderPage(data: Record<string, unknown>) {
    vi.mocked(getMyWeeklyPayroll).mockResolvedValue({
        success: true,
        data,
    } as never);
    render(await MyGajiPage({ searchParams: Promise.resolve({}) }));
}

afterEach(cleanup);

describe('MyGajiPage weekly estimate', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'e-1',
        } as never);
        vi.mocked(getMyPayslips).mockResolvedValue({
            success: true,
            data: [],
        } as never);
        vi.mocked(getMyLoansAndBpjs).mockResolvedValue({
            success: true,
            data: { loans: [], bpjs: { participant: false, deduction: 0 } },
        } as never);
    });

    it('labels the pay week by its calendar dates', async () => {
        await renderPage(weekly());

        expect(
            screen.getByText(/12 Des 2026\s+-\s+18 Des 2026/),
        ).toBeTruthy();
        expect(screen.queryByText(/Premi hadir/)).toBeNull();
        expect(screen.queryByText(/Pembulatan/)).toBeNull();
    });

    it('shows an earned premi hadir and the rounding in the estimate', async () => {
        await renderPage(
            weekly({
                attendanceBonus: 50000,
                attendanceBonusStatus: 'EARNED',
                roundingAdjustment: -400,
                grossPay: 313600,
                netPay: 313600,
            }),
        );

        expect(
            screen.getByText(/Premi hadir minggu ini/).textContent,
        ).toContain('50.000');
        expect(screen.getByText(/Pembulatan:/).textContent).toMatch(
            /-Rp\s400/,
        );
        expect(screen.getByText('Bersih Estimasi').parentElement?.textContent).toContain(
            '313.600',
        );
    });

    it('tells a recipient why the premi is not counted yet', async () => {
        await renderPage(weekly({ attendanceBonusStatus: 'FORFEITED_LATE' }));

        expect(
            screen.getByText('Premi hadir: Hangus karena telat'),
        ).toBeTruthy();
    });

    it('shows the kasbon deduction and lists only active loans', async () => {
        vi.mocked(getMyLoansAndBpjs).mockResolvedValue({
            success: true,
            data: {
                loans: [
                    { id: 'l-1', loanNumber: 'KSB-1', remaining: 400000, status: 'ACTIVE', type: 'INSTALLMENT' },
                    { id: 'l-2', loanNumber: 'KSB-2', remaining: 0, status: 'PAID_OFF', type: 'INSTALLMENT' },
                ],
                bpjs: { participant: false, deduction: 0 },
            },
        } as never);
        await renderPage(weekly({ loanDeduction: 100000, netPay: 164000 }));

        expect(
            screen.getByText(/Potongan kasbon minggu ini/).textContent,
        ).toContain('100.000');
        expect(screen.getByText(/KSB-1/).textContent).toContain('Cicilan');
        expect(screen.queryByText(/KSB-2/)).toBeNull();
    });
});

describe('MyGajiPage libur dibayar', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'e-1',
        } as never);
        vi.mocked(getMyPayslips).mockResolvedValue({
            success: true,
            data: [],
        } as never);
        vi.mocked(getMyLoansAndBpjs).mockResolvedValue({
            success: true,
            data: { loans: [], bpjs: { participant: false, deduction: 0 } },
        } as never);
    });

    it('menampilkan libur dibayar bila nilainya lebih dari 0', async () => {
        await renderPage(weekly({ totalHolidayPay: 88000 }));

        expect(screen.getByText(/Libur dibayar/).textContent).toContain(
            '88.000',
        );
    });

    it('tidak menampilkannya bila 0', async () => {
        await renderPage(weekly({ totalHolidayPay: 0 }));

        expect(screen.queryByText(/Libur dibayar/)).toBeNull();
    });
});
