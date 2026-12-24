// @vitest-environment jsdom

import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { Employee360PayrollMonthlyTab } from '../Employee360PayrollMonthlyTab';
import { Employee360PayrollWeeklyTab } from '../Employee360PayrollWeeklyTab';
import {
    listPayslipsByEmployee,
    listActiveAllowances,
} from '@/actions/hrd/payslips-employee';
import { getEmployeeWeeklyPayroll } from '@/actions/hrd/payroll';

vi.mock('@/actions/hrd/payslips-employee', () => ({
    listPayslipsByEmployee: vi.fn(),
    listActiveAllowances: vi.fn(),
}));
vi.mock('@/actions/hrd/payroll', () => ({
    getEmployeeWeeklyPayroll: vi.fn(),
}));

const RAW_ENUMS = [
    'DRAFT',
    'FINALIZED',
    'PAID',
    'PRESENT',
    'ABSENT',
    'ON_LEAVE',
    'Rate Missing',
    'Prorata',
    'Kg Exception',
];

function expectNoRawEnums(container: HTMLElement) {
    const texts = Array.from(container.querySelectorAll('*'))
        .filter((el) => el.children.length === 0)
        .map((el) => el.textContent?.trim() ?? '');
    for (const raw of RAW_ENUMS) {
        expect(texts).not.toContain(raw);
    }
}

function payslip(id: string, status: string, month: number) {
    return {
        id,
        employeeId: 'e-1',
        baseSalary: 1000,
        allowanceTotal: 0,
        thrAmount: 0,
        prorationDeduction: 0,
        grossPay: 1000,
        bpjsDeduction: 0,
        loanDeduction: 0,
        otherDeductions: 0,
        deductionTotal: 0,
        netPay: 1000,
        status,
        payrollPeriod: { id: `p-${id}`, year: 2026, month, status: 'OPEN' },
    };
}

describe('Employee360PayrollMonthlyTab labels', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(listActiveAllowances).mockResolvedValue({
            success: true,
            data: [],
        } as never);
        vi.mocked(listPayslipsByEmployee).mockResolvedValue({
            success: true,
            data: [
                payslip('a', 'DRAFT', 1),
                payslip('b', 'FINALIZED', 2),
                payslip('c', 'PAID', 3),
            ],
        } as never);
    });

    it('uses "Potongan absensi & prorata" and Indonesian payslip status labels', async () => {
        const { container } = render(
            <Employee360PayrollMonthlyTab employeeId="e-1" />,
        );
        await waitFor(() => expect(screen.getByText('Januari 2026')).toBeTruthy());

        expect(screen.getByText('Potongan absensi & prorata')).toBeTruthy();
        expect(screen.getByText('Draf')).toBeTruthy();
        expect(screen.getByText('Difinalisasi')).toBeTruthy();
        expect(screen.getByText('Dibayar')).toBeTruthy();
        expectNoRawEnums(container);
    });
});

function weekly(overrides: Record<string, unknown>) {
    return {
        employeeId: 'e-1',
        employeeName: 'Budi Contoh',
        employeeCode: 'EMP-001',
        payType: 'DAILY',
        weekStart: new Date('2026-05-04T00:00:00Z'),
        weekEnd: new Date('2026-05-10T00:00:00Z'),
        daysWorked: 1,
        daysAbsent: 1,
        totalActualHours: 8,
        totalOvertimeHours: 0,
        totalDailyEarnings: 100,
        totalOvertimeEarnings: 0,
        totalPieceEarnings: 0,
        totalKgPaid: 0,
        totalKgUnpaid: 0,
        totalEarnings: 100,
        attendanceBonus: 0,
        roundingAdjustment: 0,
        loanDeduction: 0,
        bpjsDeduction: 0,
        isBpjsWeek: false,
        netPay: 100,
        records: [],
        pieceLines: [],
        exceptions: [],
        ...overrides,
    };
}

describe('Employee360PayrollWeeklyTab labels', () => {
    beforeEach(() => vi.resetAllMocks());

    it('renders attendance statuses in Indonesian', async () => {
        const record = (status: string) => ({
            date: new Date('2026-05-04T00:00:00Z'),
            shiftName: `Shift ${status}`,
            status,
            actualHours: 8,
            overtimeHours: 0,
            dailyEarnings: 100,
            overtimeEarnings: 0,
            totalEarnings: 100,
        });
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({
                records: [record('PRESENT'), record('ABSENT'), record('ON_LEAVE')],
            }),
        } as never);

        const { container } = render(
            <Employee360PayrollWeeklyTab employeeId="e-1" />,
        );
        await waitFor(() => expect(screen.getByText('Shift PRESENT')).toBeTruthy());

        expect(screen.getByText('Hadir')).toBeTruthy();
        expect(screen.getByText('Alfa')).toBeTruthy();
        expect(screen.getByText('Izin')).toBeTruthy();
        expectNoRawEnums(container);
    });

    it('labels missing piece rate and unpaid kg in Indonesian', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({
                payType: 'PIECE',
                totalKgUnpaid: 12,
                pieceLines: [
                    {
                        executionId: 'x-1',
                        date: new Date('2026-05-04T00:00:00Z'),
                        machineType: 'EXTRUDER',
                        quantityKg: 12,
                        ratePerKg: null,
                        pieceEarnings: null,
                        paid: false,
                        reason: 'NO_RATE',
                    },
                ],
            }),
        } as never);

        const { container } = render(
            <Employee360PayrollWeeklyTab employeeId="e-1" />,
        );
        await waitFor(() =>
            expect(screen.getByText('Tarif belum diatur')).toBeTruthy(),
        );

        expect(screen.getByText('Kg Belum Dibayar')).toBeTruthy();
        expectNoRawEnums(container);
    });
});

describe('Employee360PayrollWeeklyTab incomplete days warning', () => {
    beforeEach(() => vi.resetAllMocks());

    it('warns with the dates when the employee has days without clock-out', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({
                incompleteDays: 2,
                incompleteDates: ['2026-05-04', '2026-05-06'],
            }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        await waitFor(() =>
            expect(screen.getByText(/2 hari belum ada jam pulang/)).toBeTruthy(),
        );
        expect(screen.getByText(/4 Mei 2026, 6 Mei 2026/)).toBeTruthy();
        expect(
            screen
                .getByRole('link', { name: /Sesi belum pulang/ })
                .getAttribute('href'),
        ).toBe('/hrd/attendance?status=stale');
    });

    it('shows no warning when there are no incomplete days or the field is absent', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({ incompleteDays: 0, incompleteDates: [] }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        await waitFor(() => expect(screen.getByText('Gaji Mingguan')).toBeTruthy());
        expect(screen.queryByText(/belum ada jam pulang/)).toBeNull();
    });
});

describe('Employee360PayrollWeeklyTab weekly rules', () => {
    beforeEach(() => vi.resetAllMocks());

    it('shows premi hadir and the rounding adjustment when the week has them', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({
                totalDailyEarnings: 263600,
                totalEarnings: 263600,
                attendanceBonus: 50000,
                roundingAdjustment: 400,
                netPay: 314000,
            }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        await waitFor(() => expect(screen.getByText('Premi Hadir')).toBeTruthy());
        expect(
            screen.getByText('Premi Hadir').parentElement?.textContent,
        ).toContain('50.000');
        expect(
            screen.getByText('Pembulatan').parentElement?.textContent,
        ).toMatch(/\+Rp\s400/);
        expect(
            screen.getByText('Net Pay').parentElement?.textContent,
        ).toContain('314.000');
    });

    it('keeps the summary unchanged for a week without premi or rounding', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({ attendanceBonus: 0, roundingAdjustment: 0 }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        await waitFor(() => expect(screen.getByText('Gaji Mingguan')).toBeTruthy());
        expect(screen.queryByText('Premi Hadir')).toBeNull();
        expect(screen.queryByText('Pembulatan')).toBeNull();
    });

    it('labels the pay week by its calendar dates in any device time zone', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({
                weekStart: new Date('2026-05-02T00:00:00.000Z'),
                weekEnd: new Date('2026-05-08T23:59:59.999Z'),
            }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        await waitFor(() =>
            expect(screen.getByText('2 Mei 2026 — 8 Mei 2026')).toBeTruthy(),
        );
    });
});

describe('Employee360PayrollWeeklyTab libur dibayar', () => {
    beforeEach(() => vi.resetAllMocks());

    it('menjelaskan libur dibayar di dalam upah harian', async () => {
        vi.mocked(getEmployeeWeeklyPayroll).mockResolvedValue({
            success: true,
            data: weekly({ totalHolidayPay: 88000 }),
        } as never);

        render(<Employee360PayrollWeeklyTab employeeId="e-1" />);

        const note = await screen.findByText(/Libur dibayar/);
        expect(note.textContent).toContain('88.000');
    });
});
