import { describe, expect, it } from 'vitest';
import type { WeeklyPayroll } from '../payroll-service';
import type { WeeklyPayrollDay } from '../weekly-payroll-days';
import {
    buildWeeklyPayslip,
    buildWeeklyPayslips,
    hasWeeklyPayslip,
} from '../weekly-payslip-view';

function day(
    date: string,
    overrides: Partial<WeeklyPayrollDay> = {},
): WeeklyPayrollDay {
    return {
        date,
        status: 'PRESENT',
        statusWithoutHoliday: 'PRESENT',
        isLate: false,
        leaveTypes: [],
        actualHours: 8,
        dailyWage: 88000,
        overtimePay: 0,
        pieceEarnings: 0,
        pieceKg: 0,
        pieceRate: null,
        amount: 88000,
        holidayName: null,
        holidayPay: 0,
        isSundayDouble: false,
        ...overrides,
    };
}

const idle = (date: string, status: WeeklyPayrollDay['status']) =>
    day(date, {
        status,
        actualHours: null,
        dailyWage: 0,
        amount: 0,
    });

function payroll(overrides: Partial<WeeklyPayroll> = {}): WeeklyPayroll {
    return {
        employeeId: 'emp-1',
        employeeName: 'Budi',
        employeeCode: 'EMP-001',
        payType: 'DAILY',
        weekStart: new Date('2026-12-14T00:00:00.000Z'),
        weekEnd: new Date('2026-12-20T23:59:59.999Z'),
        daysWorked: 3,
        daysAbsent: 0,
        totalActualHours: 24,
        totalOvertimeHours: 0,
        totalDailyEarnings: 264000,
        totalHolidayPay: 0,
        totalOvertimeEarnings: 0,
        totalPieceEarnings: 0,
        totalKgPaid: 0,
        totalKgUnpaid: 0,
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
        days: [
            day('2026-12-14'),
            day('2026-12-15'),
            day('2026-12-16'),
            idle('2026-12-17', 'NO_RECORD'),
            idle('2026-12-18', 'UPCOMING'),
            idle('2026-12-19', 'UPCOMING'),
            idle('2026-12-20', 'UPCOMING'),
        ],
        records: [],
        pieceLines: [],
        exceptions: [],
        incompleteDays: 0,
        incompleteDates: [],
        ...overrides,
    };
}

describe('buildWeeklyPayslip', () => {
    it('lays out the sample slip: three days, premi hadir, total', () => {
        const slip = buildWeeklyPayslip(payroll());

        expect(slip).toMatchObject({
            employeeName: 'Budi',
            employeeCode: 'EMP-001',
            weekStart: '2026-12-14',
            weekEnd: '2026-12-20',
            attendanceBonus: { amount: 50000, note: null },
            total: 314000,
            roundedTotal: 314000,
            bpjsDeduction: 0,
            netPay: 314000,
        });
        expect(slip.rows).toEqual([
            { date: '2026-12-14', hasWage: true, note: null, isLate: false, dailyWage: 88000, overtimePay: 0, amount: 88000, quantityKg: null, ratePerKg: null },
            { date: '2026-12-15', hasWage: true, note: null, isLate: false, dailyWage: 88000, overtimePay: 0, amount: 88000, quantityKg: null, ratePerKg: null },
            { date: '2026-12-16', hasWage: true, note: null, isLate: false, dailyWage: 88000, overtimePay: 0, amount: 88000, quantityKg: null, ratePerKg: null },
            { date: '2026-12-17', hasWage: false, note: 'Tanpa keterangan', isLate: false, dailyWage: 0, overtimePay: 0, amount: 0, quantityKg: null, ratePerKg: null },
        ]);
    });

    it('shows leave, absence and days without a record with a label, skipping Sundays and days still to come', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                days: [
                    day('2026-12-14'),
                    { ...idle('2026-12-15', 'PAID_LEAVE'), leaveTypes: ['PERMISSION', 'SICK'] },
                    { ...idle('2026-12-16', 'UNPAID_LEAVE'), leaveTypes: ['UNPAID'] },
                    idle('2026-12-17', 'LEAVE'),
                    idle('2026-12-18', 'ABSENT'),
                    idle('2026-12-19', 'NO_RECORD'),
                    idle('2026-12-20', 'NO_RECORD'),
                    idle('2026-12-21', 'UPCOMING'),
                ],
            }),
        );

        expect(slip.rows.map((r) => [r.date, r.note, r.hasWage, r.amount])).toEqual([
            ['2026-12-14', null, true, 88000],
            ['2026-12-15', 'Sakit', false, 0],
            ['2026-12-16', 'Izin tanpa upah', false, 0],
            ['2026-12-17', 'Izin', false, 0],
            ['2026-12-18', 'Alpa', false, 0],
            ['2026-12-19', 'Tanpa keterangan', false, 0],
        ]);
    });

    it('skips a Sunday without a record and a day that is still to come', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                days: [
                    idle('2026-12-20', 'NO_RECORD'),
                    idle('2026-12-21', 'UPCOMING'),
                ],
            }),
        );

        expect(slip.rows).toEqual([]);
    });

    it('shows a Sunday without a record when it carries an amount', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                days: [
                    {
                        ...idle('2026-12-20', 'NO_RECORD'),
                        pieceEarnings: 30000,
                        pieceKg: 200,
                        amount: 30000,
                    },
                ],
            }),
        );

        expect(slip.rows).toEqual([
            {
                date: '2026-12-20',
                hasWage: true,
                note: null,
                isLate: false,
                dailyWage: 30000,
                overtimePay: 0,
                amount: 30000,
                quantityKg: 200,
                ratePerKg: null,
            },
        ]);
    });

    it('explains a present day that has no clock-out yet', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                days: [day('2026-12-14', { actualHours: null, dailyWage: 0, amount: 0 })],
            }),
        );

        expect(slip.rows[0]).toMatchObject({
            hasWage: true,
            note: 'Absen pulang belum tercatat',
            amount: 0,
        });
    });

    it('keeps overtime and lateness per day', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                days: [
                    day('2026-12-14', { isLate: true, overtimePay: 16500, amount: 104500 }),
                ],
            }),
        );

        expect(slip.rows[0]).toMatchObject({
            isLate: true,
            dailyWage: 88000,
            overtimePay: 16500,
            amount: 104500,
        });
    });

    it('puts piece earnings in the per-day column for a piece worker', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                days: [
                    day('2026-12-14', { dailyWage: 0, overtimePay: 0, pieceEarnings: 75000, amount: 75000 }),
                ],
            }),
        );

        expect(slip.rows[0]).toMatchObject({
            dailyWage: 75000,
            overtimePay: 0,
            amount: 75000,
        });
    });

    it('carries the paid kg per row and the weekly total for a piece worker', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                totalKgPaid: 334.8,
                days: [
                    day('2026-12-14', { dailyWage: 0, pieceEarnings: 50220, pieceKg: 334.8025, amount: 50220 }),
                    idle('2026-12-15', 'NO_RECORD'),
                ],
            }),
        );

        expect(slip.rows.map((r) => r.quantityKg)).toEqual([334.8025, 0]);
        // Total = jumlah baris, bukan totalKgPaid yang dibulatkan 2 desimal.
        expect(slip.totalKg).toBe(334.8025);
    });

    it('carries the day rate for a piece worker, or null when it is not a single rate', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                days: [
                    day('2026-12-14', { dailyWage: 0, pieceEarnings: 167400, pieceKg: 334.8, pieceRate: 500, amount: 167400 }),
                    day('2026-12-15', { dailyWage: 0, pieceEarnings: 137400, pieceKg: 334.8, pieceRate: null, amount: 137400 }),
                ],
            }),
        );

        expect(slip.rows.map((r) => r.ratePerKg)).toEqual([500, null]);
    });

    it('has no rate for a daily employee', () => {
        const slip = buildWeeklyPayslip(
            payroll({ days: [day('2026-12-14', { pieceRate: 500 })] }),
        );

        expect(slip.rows[0].ratePerKg).toBeNull();
    });

    it('has no kg for a daily employee', () => {
        const slip = buildWeeklyPayslip(payroll());

        expect(slip.rows.every((r) => r.quantityKg === null)).toBe(true);
        expect(slip.totalKg).toBeNull();
    });

    it('shows a piece worker day paid without attendance as a wage row, not as "Tanpa keterangan"', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                days: [
                    {
                        ...idle('2026-12-17', 'NO_RECORD'),
                        pieceEarnings: 75000,
                        pieceKg: 500,
                        amount: 75000,
                    },
                ],
            }),
        );

        expect(slip.rows).toEqual([
            {
                date: '2026-12-17',
                hasWage: true,
                note: null,
                isLate: false,
                dailyWage: 75000,
                overtimePay: 0,
                amount: 75000,
                quantityKg: 500,
                ratePerKg: null,
            },
        ]);
    });

    it('keeps the leave label on a paid piece day that was also on leave', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                payType: 'PIECE',
                days: [
                    {
                        ...idle('2026-12-17', 'ABSENT'),
                        pieceEarnings: 75000,
                        amount: 75000,
                    },
                ],
            }),
        );

        expect(slip.rows[0]).toMatchObject({
            hasWage: true,
            note: 'Alpa',
            dailyWage: 75000,
            amount: 75000,
        });
    });

    it.each([
        ['DISABLED', null],
        ['NOT_RECIPIENT', null],
        ['NOT_MET', { amount: 0, note: 'Syarat hadir belum terpenuhi' }],
        ['FORFEITED_LATE', { amount: 0, note: 'Hangus karena telat' }],
    ] as const)('premi hadir line for status %s', (status, expected) => {
        const slip = buildWeeklyPayslip(
            payroll({
                attendanceBonus: 0,
                attendanceBonusStatus: status,
                grossPay: 264000,
                netPay: 264000,
            }),
        );

        expect(slip.attendanceBonus).toEqual(expected);
        expect(slip.total).toBe(264000);
    });

    it('reports rounding and deductions as computed by the service', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                totalEarnings: 264200,
                grossPay: 315000,
                roundingAdjustment: 800,
                bpjsDeduction: 37500,
                netPay: 277500,
            }),
        );

        expect(slip).toMatchObject({
            total: 314200,
            roundedTotal: 315000,
            bpjsDeduction: 37500,
            netPay: 277500,
        });
    });
});

describe('hasWeeklyPayslip / buildWeeklyPayslips', () => {
    const noActivity = payroll({
        employeeId: 'emp-2',
        totalEarnings: 0,
        attendanceBonus: 0,
        attendanceBonusStatus: 'DISABLED',
        grossPay: 0,
        netPay: 0,
        days: [idle('2026-12-14', 'NO_RECORD'), idle('2026-12-18', 'UPCOMING')],
    });

    it('skips monthly employees and employees without any record', () => {
        expect(hasWeeklyPayslip(payroll())).toBe(true);
        expect(hasWeeklyPayslip(payroll({ payType: 'MONTHLY' }))).toBe(false);
        expect(hasWeeklyPayslip(noActivity)).toBe(false);
    });

    it('keeps an employee who was only on leave or absent', () => {
        expect(
            hasWeeklyPayslip({
                ...noActivity,
                days: [idle('2026-12-14', 'ABSENT')],
            }),
        ).toBe(true);
    });

    it('keeps an employee whose week only carries a deduction', () => {
        expect(
            hasWeeklyPayslip({ ...noActivity, bpjsDeduction: 150000, netPay: -150000 }),
        ).toBe(true);
    });

    it('builds one slip per eligible employee, in order', () => {
        const slips = buildWeeklyPayslips([
            payroll(),
            payroll({ employeeId: 'emp-m', payType: 'MONTHLY' }),
            noActivity,
            payroll({ employeeId: 'emp-3', employeeName: 'Citra' }),
        ]);

        expect(slips.map((s) => s.employeeId)).toEqual(['emp-1', 'emp-3']);
    });
});

describe('kasbon on the weekly payslip', () => {
    const loan = {
        loanId: 'loan-1',
        loanNumber: 'KSB-1',
        status: 'ACTIVE' as const,
        installmentAmount: 100000,
        deducted: 100000,
        paidElsewhere: 0,
        suggested: 0,
        remainingBalance: 300000,
        balanceAfterWeek: 400000,
    };

    it('carries the deduction and the balance at the end of that week', () => {
        expect(
            buildWeeklyPayslip(
                payroll({ loanDeduction: 100000, loans: [loan] }),
            ),
        ).toMatchObject({
            loanDeduction: 100000,
            loanBalance: 400000,
            isLoanDeductionPending: false,
        });
    });

    it('flags an instalment that has not been recorded', () => {
        expect(
            buildWeeklyPayslip(
                payroll({ loans: [{ ...loan, deducted: 0, suggested: 100000 }] }),
            ),
        ).toMatchObject({ loanDeduction: 0, isLoanDeductionPending: true });
    });

    it('has no balance line without a kasbon', () => {
        expect(buildWeeklyPayslip(payroll()).loanBalance).toBeNull();
    });

    it('still prints a slip when a deduction cancels out the pay', () => {
        expect(
            hasWeeklyPayslip(
                payroll({ netPay: 0, loanDeduction: 100000, days: [] }),
            ),
        ).toBe(true);
    });
});

describe('slip mingguan — libur dan Minggu 2x', () => {
    const holidayDay = (date: string, holidayPay: number) =>
        day(date, {
            status: 'HOLIDAY',
            actualHours: null,
            dailyWage: 0,
            holidayName: 'Libur bersama',
            holidayPay,
            amount: holidayPay,
        });

    it('menampilkan libur dibayar beserta nominalnya', () => {
        const slip = buildWeeklyPayslip(
            payroll({ days: [holidayDay('2026-12-17', 88000)] }),
        );

        expect(slip.rows).toEqual([
            expect.objectContaining({
                note: 'Libur: Libur bersama',
                hasWage: true,
                dailyWage: 88000,
                amount: 88000,
            }),
        ]);
    });

    it('menampilkan libur tidak dibayar sebagai keterangan', () => {
        const slip = buildWeeklyPayslip(
            payroll({ days: [holidayDay('2026-12-17', 0)] }),
        );

        expect(slip.rows[0]).toMatchObject({
            note: 'Libur: Libur bersama',
            hasWage: false,
            amount: 0,
        });
    });

    it('memberi catatan "Minggu 2x" dan menggabungkannya', () => {
        const slip = buildWeeklyPayslip(
            payroll({
                days: [
                    day('2026-12-13', { isSundayDouble: true }),
                    day('2026-12-20', {
                        isSundayDouble: true,
                        actualHours: null,
                    }),
                ],
            }),
        );

        expect(slip.rows.map((r) => r.note)).toEqual([
            'Minggu 2x',
            'Absen pulang belum tercatat, Minggu 2x',
        ]);
    });

    it('tidak membuat slip kosong untuk libur tanpa upah saja', () => {
        const nothing = {
            netPay: 0,
            days: [holidayDay('2026-12-17', 0)],
        };

        expect(hasWeeklyPayslip(payroll(nothing))).toBe(false);
        expect(
            hasWeeklyPayslip(
                payroll({ days: [holidayDay('2026-12-17', 88000)] }),
            ),
        ).toBe(true);
    });
});
