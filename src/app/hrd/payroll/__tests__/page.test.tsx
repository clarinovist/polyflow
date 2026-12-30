// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PayrollPage from '../page';
import { getAllWeeklyPayroll } from '@/actions/hrd/payroll';
import { getWeeklyLoanDeductionAccess } from '@/actions/hrd/weekly-loan-deductions';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';

vi.mock('@/actions/hrd/weekly-loan-deductions', () => ({
    getWeeklyLoanDeductionAccess: vi.fn(),
    recordWeeklyLoanDeductions: vi.fn(),
}));
vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/actions/hrd/payroll', () => ({
    getAllWeeklyPayroll: vi.fn(),
}));
vi.mock('@/components/common/url-week-picker', () => ({
    UrlWeekPicker: (props: { currentDate: Date; weekStartDay?: number }) => (
        <div
            data-testid="week-picker"
            data-current={props.currentDate.toISOString()}
            data-week-start-day={props.weekStartDay}
        />
    ),
}));

const DEFAULT_WEEK = {
    weekStart: new Date('2026-07-13T00:00:00.000Z'),
    weekEnd: new Date('2026-07-19T23:59:59.999Z'),
};

function row(overrides: Record<string, unknown> = {}) {
    return {
        employeeId: 'e-1',
        employeeName: 'Fiktif Satu',
        employeeCode: 'EMP-1',
        payType: 'DAILY',
        weekStart: DEFAULT_WEEK.weekStart,
        weekEnd: DEFAULT_WEEK.weekEnd,
        daysWorked: 3,
        daysAbsent: 0,
        totalActualHours: 8,
        totalOvertimeHours: 0,
        totalDailyEarnings: 120000,
        totalOvertimeEarnings: 0,
        totalPieceEarnings: 0,
        totalKgPaid: 0,
        totalKgUnpaid: 0,
        totalEarnings: 120000,
        attendanceBonus: 0,
        attendanceBonusStatus: 'DISABLED',
        grossPay: 120000,
        roundingAdjustment: 0,
        loanDeduction: 0,
        loans: [],
        bpjsDeduction: 0,
        isBpjsWeek: false,
        netPay: 120000,
        days: [],
        records: [],
        pieceLines: [],
        exceptions: [],
        incompleteDays: 0,
        incompleteDates: [],
        ...overrides,
    };
}

async function renderPage(
    rows: unknown[],
    policy: WeeklyPayrollPolicy = DEFAULT_WEEKLY_PAYROLL_POLICY,
    week = DEFAULT_WEEK,
) {
    vi.mocked(getAllWeeklyPayroll).mockResolvedValue({
        success: true,
        data: { ...week, policy, rows },
    } as never);
    render(await PayrollPage({ searchParams: Promise.resolve({}) }));
}

const rowOf = (code: string) => screen.getByText(code).closest('tr')!;

afterEach(cleanup);

describe('PayrollPage incomplete days warning', () => {
    beforeEach(() => vi.resetAllMocks());

    it('shows no warning when nobody has incomplete days', async () => {
        await renderPage([row(), row({ employeeId: 'e-2' })]);

        expect(screen.queryByText(/tanpa jam pulang/)).toBeNull();
    });

    it('counts employees with incomplete days and links to the stale list', async () => {
        await renderPage([
            row({ incompleteDays: 2, incompleteDates: ['2026-07-14', '2026-07-15'] }),
            row({ employeeId: 'e-2', employeeCode: 'EMP-2', incompleteDays: 1, incompleteDates: ['2026-07-16'] }),
            row({ employeeId: 'e-3', employeeCode: 'EMP-3' }),
        ]);

        expect(
            screen.getByText(/2 karyawan harian punya hari tanpa jam pulang/),
        ).toBeTruthy();
        const link = screen.getByRole('link', { name: /Sesi belum pulang/ });
        expect(link.getAttribute('href')).toBe('/hrd/attendance?status=stale');
    });

    it('shows a per-row badge only for employees with incomplete days', async () => {
        await renderPage([
            row({ incompleteDays: 2, incompleteDates: ['2026-07-14', '2026-07-15'] }),
            row({ employeeId: 'e-2', employeeCode: 'EMP-2' }),
        ]);

        expect(screen.getAllByText('2 hari tanpa jam pulang')).toHaveLength(1);
    });

    it('leaves existing totals untouched', async () => {
        await renderPage([
            row({ incompleteDays: 1, incompleteDates: ['2026-07-14'] }),
        ]);

        expect(screen.getAllByText(/120\.000/).length).toBeGreaterThan(0);
        expect(screen.getByText('Total (1 karyawan)')).toBeTruthy();
    });
});

describe('PayrollPage weekly rules', () => {
    beforeEach(() => vi.resetAllMocks());

    it('keeps the classic columns and month-end BPJS wording under the default rules', async () => {
        await renderPage([row()]);

        expect(
            screen.queryByRole('columnheader', { name: 'Premi hadir' }),
        ).toBeNull();
        expect(
            screen.queryByRole('columnheader', { name: 'Pembulatan' }),
        ).toBeNull();
        expect(screen.getByText('bukan minggu akhir')).toBeTruthy();
        expect(
            screen.getAllByText(
                /BPJS dipotong sebulan sekali di minggu yang memuat akhir bulan/,
            ).length,
        ).toBeGreaterThan(0);
    });

    it('shows premi hadir per employee with the reason when it is not earned', async () => {
        const policy: WeeklyPayrollPolicy = {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            attendanceBonus: {
                ...DEFAULT_WEEKLY_PAYROLL_POLICY.attendanceBonus,
                enabled: true,
                defaultAmount: 50000,
            },
        };
        await renderPage(
            [
                row({
                    attendanceBonus: 50000,
                    attendanceBonusStatus: 'EARNED',
                    grossPay: 170000,
                    netPay: 170000,
                }),
                row({ employeeId: 'e-2', employeeCode: 'EMP-2', attendanceBonusStatus: 'FORFEITED_LATE' }),
                row({ employeeId: 'e-3', employeeCode: 'EMP-3', attendanceBonusStatus: 'NOT_MET' }),
                row({ employeeId: 'e-4', employeeCode: 'EMP-4', attendanceBonusStatus: 'NOT_RECIPIENT' }),
            ],
            policy,
        );

        expect(
            screen.getByRole('columnheader', { name: 'Premi hadir' }),
        ).toBeTruthy();
        expect(within(rowOf('EMP-1')).getByText(/50\.000/)).toBeTruthy();
        // Bruto dan netto sudah memuat premi.
        expect(within(rowOf('EMP-1')).getAllByText(/170\.000/)).toHaveLength(2);
        expect(
            within(rowOf('EMP-2')).getByText('Hangus karena telat'),
        ).toBeTruthy();
        expect(
            within(rowOf('EMP-3')).getByText('Syarat hadir belum terpenuhi'),
        ).toBeTruthy();
        expect(within(rowOf('EMP-4')).queryByText(/Hangus|Syarat/)).toBeNull();
    });

    it('shows the rounding adjustment next to the rounded gross', async () => {
        const policy: WeeklyPayrollPolicy = {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            rounding: { unit: 1000, direction: 'NEAREST' },
        };
        await renderPage(
            [
                row({
                    totalDailyEarnings: 119600,
                    totalEarnings: 119600,
                    roundingAdjustment: 400,
                    grossPay: 120000,
                    netPay: 120000,
                }),
            ],
            policy,
        );

        expect(
            screen.getByRole('columnheader', { name: 'Pembulatan' }),
        ).toBeTruthy();
        expect(within(rowOf('EMP-1')).getByText(/^\+Rp\s400$/)).toBeTruthy();
        expect(within(rowOf('EMP-1')).getAllByText(/120\.000/)).toHaveLength(2);
    });

    it('words the week without BPJS by the chosen timing', async () => {
        await renderPage([row()], {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            bpjs: { timing: 'EVERY_WEEK' },
        });

        expect(screen.getByText('minggu kelima')).toBeTruthy();
        expect(screen.queryByText('bukan minggu akhir')).toBeNull();
        expect(
            screen.getAllByText(/BPJS dipotong seperempat tiap minggu/).length,
        ).toBeGreaterThan(0);
    });

    it('gives the picker the computed pay week and the tenant week start', async () => {
        await renderPage(
            [row()],
            { ...DEFAULT_WEEKLY_PAYROLL_POLICY, weekStartDay: 6 },
            {
                weekStart: new Date('2026-07-11T00:00:00.000Z'),
                weekEnd: new Date('2026-07-17T23:59:59.999Z'),
            },
        );

        const picker = screen.getByTestId('week-picker');
        expect(picker.getAttribute('data-current')).toBe(
            '2026-07-11T00:00:00.000Z',
        );
        expect(picker.getAttribute('data-week-start-day')).toBe('6');
        expect(screen.getByText(/Periode 11 Jul 2026 – 17 Jul 2026/)).toBeTruthy();
    });

    it('explains a period changed by a special cut-off, and only that one', async () => {
        const policy: WeeklyPayrollPolicy = {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            weekStartDay: 5,
            attendanceBonus: {
                ...DEFAULT_WEEKLY_PAYROLL_POLICY.attendanceBonus,
                enabled: true,
            },
            cutoffs: [
                {
                    cutoffDate: '2026-12-29',
                    minDaysPresent: 5,
                    nextMinDaysPresent: null,
                    bpjs: 'THIS_PERIOD',
                },
            ],
        };
        await renderPage([row()], policy, {
            weekStart: new Date('2026-12-25T00:00:00.000Z'),
            weekEnd: new Date('2026-12-29T23:59:59.999Z'),
        });
        const note = screen.getByRole('note').textContent;
        expect(note).toContain('Cut off khusus 29 Des 2026');
        expect(note).toContain('minimal 5 hari');
        cleanup();

        await renderPage([row()], policy, {
            weekStart: new Date('2027-01-08T00:00:00.000Z'),
            weekEnd: new Date('2027-01-14T23:59:59.999Z'),
        });
        expect(screen.queryByRole('note')).toBeNull();
    });

    it('links to the printable slips of the shown week', async () => {
        await renderPage([
            row(),
            row({
                employeeId: 'e-2',
                employeeCode: 'EMP-2',
                employeeName: 'Fiktif Dua',
                payType: 'MONTHLY',
            }),
        ]);

        expect(
            screen
                .getByRole('link', { name: /Cetak slip$/ })
                .getAttribute('href'),
        ).toBe('/hrd/payroll/slips?date=2026-07-13');
        expect(
            screen
                .getByRole('link', { name: 'Cetak slip Fiktif Satu' })
                .getAttribute('href'),
        ).toBe('/hrd/payroll/slips?date=2026-07-13&employeeId=e-1');
        // Karyawan bulanan digaji lewat slip bulanan.
        expect(
            screen.queryByRole('link', { name: 'Cetak slip Fiktif Dua' }),
        ).toBeNull();
    });

    it('lists the rules in use with a link to change them', async () => {
        await renderPage([row()]);

        expect(screen.getByText('Aturan hitung yang dipakai')).toBeTruthy();
        expect(screen.getByText('Minggu gajian Senin–Minggu')).toBeTruthy();
        expect(
            screen
                .getByText('Ubah aturan gaji mingguan')
                .closest('a')
                ?.getAttribute('href'),
        ).toBe('/hrd/payroll/rules');
    });
});

describe('PayrollPage kasbon', () => {
    const loan = (overrides: Record<string, unknown> = {}) => ({
        loanId: 'loan-1',
        loanNumber: 'KSB-1',
        status: 'ACTIVE',
        installmentAmount: 50000,
        deducted: 0,
        paidElsewhere: 0,
        suggested: 50000,
        remainingBalance: 200000,
        balanceAfterWeek: 200000,
        ...overrides,
    });
    const allowEdit = (canEdit: boolean) =>
        vi.mocked(getWeeklyLoanDeductionAccess).mockResolvedValue({
            success: true,
            data: { canEdit, inactiveLoanCount: 1 },
        } as never);

    beforeEach(() => vi.resetAllMocks());

    it('keeps the page as it was when nobody has a kasbon', async () => {
        await renderPage([row()]);

        expect(screen.queryByText('Potongan kasbon minggu ini')).toBeNull();
        expect(screen.queryByRole('columnheader', { name: 'Kasbon' })).toBeNull();
        expect(getWeeklyLoanDeductionAccess).not.toHaveBeenCalled();
    });

    it('shows the recorded deduction per row and in the total', async () => {
        allowEdit(true);
        await renderPage([
            row({
                loanDeduction: 50000,
                netPay: 70000,
                loans: [loan({ deducted: 50000, suggested: 0 })],
            }),
            row({
                employeeId: 'e-2',
                employeeCode: 'EMP-2',
                loans: [loan({ loanId: 'loan-2' })],
            }),
        ]);

        expect(rowOf('EMP-1').textContent).toMatch(/-Rp\s50\.000/);
        expect(rowOf('EMP-2').textContent).toContain('belum dicatat');
        expect(
            screen.getByText(/^Total \(2 karyawan\)/).closest('tr')!.textContent,
        ).toMatch(/-Rp\s50\.000.*Rp\s190\.000/);
        expect(screen.getByText(/1 kasbon aktif milik karyawan nonaktif/)).toBeTruthy();
    });

    it('is read-only for users who may not record deductions', async () => {
        allowEdit(false);
        await renderPage([row({ loans: [loan()] })]);

        expect(screen.getByText('Potongan kasbon minggu ini')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Simpan potongan' })).toBeNull();
    });
});

describe('PayrollPage libur dibayar', () => {
    beforeEach(() => vi.resetAllMocks());

    it('menjelaskan libur dibayar di dalam upah harian dan totalnya', async () => {
        await renderPage([row({ totalHolidayPay: 40000 })]);

        const notes = screen.getAllByText(/termasuk Libur dibayar/);
        expect(notes).toHaveLength(2);
        expect(notes[0].textContent).toContain('40.000');
    });

    it('tidak menampilkan apa pun bila tidak ada libur dibayar', async () => {
        await renderPage([row({ totalHolidayPay: 0 })]);

        expect(screen.queryByText(/Libur dibayar/)).toBeNull();
    });
});
