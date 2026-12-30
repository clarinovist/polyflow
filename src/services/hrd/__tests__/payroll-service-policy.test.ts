import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PayrollService } from '../payroll-service';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    WEEKLY_PAYROLL_POLICY_KEY,
    type ManualOvertimeBasis,
    type OvertimeSource,
    type WeeklyPayrollPolicy,
} from '../weekly-payroll-policy';

function dec(n: number) {
    return { toNumber: () => n, valueOf: () => n };
}

const mockDb = {
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    productionExecution: { findMany: vi.fn() },
    appSetting: { findMany: vi.fn() },
    leaveRequest: { findMany: vi.fn() },
    employeeLoan: { findMany: vi.fn() },
    employeeAttendanceBonus: { findMany: vi.fn() },
    overtimeRequest: { findMany: vi.fn() },
    companyHolidayEmployee: { findMany: vi.fn() },
};
const db = mockDb as never;

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
/** Senin 20 Jul 2026 10.00 WIB: minggu 13–19 Jul sudah lewat seluruhnya. */
const AFTER_THE_WEEK = new Date('2026-07-20T03:00:00.000Z');
const WEEK_START = utc('2026-07-13');
const WEEK_END = new Date('2026-07-19T23:59:59.999Z');
const IN_WEEK = utc('2026-07-15');
const WORK_WEEK = [
    '2026-07-13',
    '2026-07-14',
    '2026-07-15',
    '2026-07-16',
    '2026-07-17',
    '2026-07-18',
];

function employee(overrides: Record<string, unknown> = {}) {
    return {
        id: 'emp-1',
        name: 'Budi',
        code: 'EMP-001',
        payType: 'DAILY',
        bpjsParticipant: false,
        bpjsEmployeeDeduction: null,
        joinDate: utc('2025-01-06'),
        ...overrides,
    };
}

function attendance(date: string, overrides: Record<string, unknown> = {}) {
    return {
        workDate: utc(date),
        status: 'PRESENT',
        clockInAt: new Date(`${date}T07:00:00+07:00`),
        clockOutAt: new Date(`${date}T15:00:00+07:00`),
        isOvertimeShift: false,
        plannedHours: dec(8),
        actualHours: dec(8),
        regularHours: dec(8),
        overtimeHours: dec(0),
        standardDayHours: dec(8),
        dailyRateSnapshot: dec(88000),
        overtimeRateSnapshot: dec(16500),
        dailyEarnings: dec(88000),
        overtimeEarnings: dec(0),
        totalEarnings: dec(88000),
        workShift: { name: 'Shift I', startTime: '07:00' },
        ...overrides,
    };
}

/** Aturan tersimpan: lembur boleh tanpa manualBasis, seperti data dari build lama. */
type StoredRules = Partial<Omit<WeeklyPayrollPolicy, 'overtime'>> & {
    overtime?: {
        source: OvertimeSource;
        manualBasis?: ManualOvertimeBasis;
        toleranceMinutes?: number;
        earlyArrivalCountsAsOvertime?: boolean;
    };
};

function storeRules(overrides: StoredRules, lateGraceMinutes?: number) {
    mockDb.appSetting.findMany.mockResolvedValue([
        {
            key: WEEKLY_PAYROLL_POLICY_KEY,
            value: JSON.stringify({
                ...DEFAULT_WEEKLY_PAYROLL_POLICY,
                ...overrides,
            }),
        },
        ...(lateGraceMinutes === undefined
            ? []
            : [
                  {
                      key: 'attendance.lateGraceMinutes',
                      value: String(lateGraceMinutes),
                  },
              ]),
    ]);
}

const bonusRule = (
    overrides: Partial<WeeklyPayrollPolicy['attendanceBonus']> = {},
): WeeklyPayrollPolicy['attendanceBonus'] => ({
    enabled: true,
    defaultAmount: 50000,
    minDaysPresent: 6,
    leaveRule: 'STRICT',
    lateForfeits: false,
    holidayCountsAsPresent: false,
    ...overrides,
});

const byDate = () =>
    PayrollService.getWeeklyPayrollByDate(db, 'emp-1', IN_WEEK);

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(AFTER_THE_WEEK);
    mockDb.employee.findUnique.mockResolvedValue(employee());
    mockDb.employee.findMany.mockResolvedValue([{ id: 'emp-1' }]);
    mockDb.attendanceRecord.findMany.mockResolvedValue([]);
    mockDb.productionExecution.findMany.mockResolvedValue([]);
    mockDb.appSetting.findMany.mockResolvedValue([]);
    mockDb.leaveRequest.findMany.mockResolvedValue([]);
    mockDb.employeeLoan.findMany.mockResolvedValue([]);
    mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([]);
    mockDb.overtimeRequest.findMany.mockResolvedValue([]);
    mockDb.companyHolidayEmployee.findMany.mockResolvedValue([]);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('PayrollService by date — rules not saved yet', () => {
    it('gives exactly the result of the explicit-week (pre-rules) calculation', async () => {
        mockDb.employee.findUnique.mockResolvedValue(
            employee({
                bpjsParticipant: true,
                bpjsEmployeeDeduction: dec(150_000),
            }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-13'),
            attendance('2026-07-14', {
                actualHours: dec(7.5),
                dailyEarnings: dec(82500),
                totalEarnings: dec(82500),
            }),
            attendance('2026-07-15', {
                actualHours: dec(9),
                overtimeHours: dec(1),
                overtimeEarnings: dec(16500),
                totalEarnings: dec(104500),
            }),
            attendance('2026-07-16', {
                status: 'ABSENT',
                clockInAt: null,
                clockOutAt: null,
                actualHours: null,
                dailyEarnings: dec(0),
                totalEarnings: dec(0),
            }),
        ]);

        const legacy = await PayrollService.getWeeklyPayroll(
            db,
            'emp-1',
            WEEK_START,
            WEEK_END,
        );
        const current = await byDate();

        expect(current).toEqual(legacy);
        expect(current.totalEarnings).toBe(275000);
        expect(current.netPay).toBe(275000);
        expect(current.attendanceBonus).toBe(0);
        expect(current.roundingAdjustment).toBe(0);
        expect(current.grossPay).toBe(275000);
    });

    it('the explicit-week call runs no settings, leave or bonus query', async () => {
        storeRules({ dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-14', {
                actualHours: dec(7.5),
                dailyEarnings: dec(82500),
                totalEarnings: dec(82500),
            }),
        ]);

        const legacy = await PayrollService.getWeeklyPayroll(
            db,
            'emp-1',
            WEEK_START,
            WEEK_END,
        );

        expect(legacy.totalDailyEarnings).toBe(82500);
        expect(mockDb.appSetting.findMany).not.toHaveBeenCalled();
        expect(mockDb.leaveRequest.findMany).not.toHaveBeenCalled();
        expect(mockDb.employeeAttendanceBonus.findMany).not.toHaveBeenCalled();
    });
});

describe('PayrollService by date — pay week', () => {
    it('follows the first day of the week chosen by the tenant', async () => {
        storeRules({ weekStartDay: 5 });

        const result = await byDate();

        expect(result.weekStart.toISOString()).toBe('2026-07-10T00:00:00.000Z');
        expect(result.weekEnd.toISOString()).toBe('2026-07-16T23:59:59.999Z');
        expect(result.days.map((d) => d.date)).toEqual([
            '2026-07-10',
            '2026-07-11',
            '2026-07-12',
            '2026-07-13',
            '2026-07-14',
            '2026-07-15',
            '2026-07-16',
        ]);
        expect(
            mockDb.attendanceRecord.findMany.mock.calls[0][0].where.workDate,
        ).toEqual({ gte: result.weekStart, lte: result.weekEnd });
    });
});

describe('PayrollService by date — daily wage and overtime rules', () => {
    const shortDay = attendance('2026-07-14', {
        actualHours: dec(7.5),
        dailyEarnings: dec(82500),
        totalEarnings: dec(82500),
    });

    it('FULL_DAY pays a short day in full', async () => {
        storeRules({ dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([shortDay]);

        const result = await byDate();

        expect(result.totalDailyEarnings).toBe(88000);
        expect(result.records[0]).toMatchObject({
            dailyEarnings: 88000,
            totalEarnings: 88000,
        });
        expect(result.days.find((d) => d.date === '2026-07-14')?.amount).toBe(
            88000,
        );
        expect(result.netPay).toBe(88000);
    });

    it('FULL_DAY leaves a second session of the day at its hour-prorated wage', async () => {
        storeRules({ dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            shortDay,
            attendance('2026-07-14', {
                isOvertimeShift: true,
                actualHours: dec(3),
                regularHours: dec(3),
                dailyEarnings: dec(33000),
                totalEarnings: dec(33000),
                workShift: { name: 'Shift II', startTime: '15:00' },
            }),
        ]);

        const result = await byDate();

        expect(result.records.map((r) => r.dailyEarnings)).toEqual([
            88000, 33000,
        ]);
        expect(result.days.find((d) => d.date === '2026-07-14')?.amount).toBe(
            121000,
        );
        expect(result.netPay).toBe(121000);
    });

    it('TOLERANCE pays in full only within the tolerance', async () => {
        storeRules({ dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 10 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-13', {
                actualHours: dec(7.9),
                dailyEarnings: dec(86900),
                totalEarnings: dec(86900),
            }),
            shortDay,
        ]);

        const result = await byDate();

        expect(result.records.map((r) => r.dailyEarnings)).toEqual([
            88000, 82500,
        ]);
        expect(result.totalEarnings).toBe(170500);
    });

    it('overtime NONE keeps the overtime hours but pays no overtime', async () => {
        storeRules({ overtime: { source: 'NONE' } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-15', {
                actualHours: dec(9),
                overtimeHours: dec(1),
                overtimeEarnings: dec(16500),
                totalEarnings: dec(104500),
            }),
        ]);

        const result = await byDate();

        expect(result.totalOvertimeHours).toBe(1);
        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.records[0].totalEarnings).toBe(88000);
        expect(result.totalEarnings).toBe(88000);
    });

    it('never applies the daily wage rule to a piece worker', async () => {
        storeRules({ dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 } });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-14', {
                actualHours: dec(7.5),
                dailyEarnings: dec(0),
                totalEarnings: dec(0),
            }),
        ]);
        mockDb.productionExecution.findMany.mockResolvedValue([
            {
                id: 'exec-1',
                startTime: new Date('2026-07-14T02:00:00.000Z'),
                quantityProduced: dec(100),
                pieceRateSnapshot: dec(150),
                pieceEarnings: dec(15000),
                pieceMachineType: 'RAFIA',
            },
        ]);

        const result = await byDate();

        expect(result.records[0].dailyEarnings).toBe(0);
        expect(result.totalDailyEarnings).toBe(0);
        expect(result.totalEarnings).toBe(15000);
        expect(result.days.find((d) => d.date === '2026-07-14')).toMatchObject(
            { status: 'PRESENT', pieceEarnings: 15000, amount: 15000 },
        );
    });

    it('applies no weekly rule to a monthly employee', async () => {
        storeRules({
            dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 },
            overtime: { source: 'NONE' },
            attendanceBonus: bonusRule({ minDaysPresent: 1 }),
            bpjs: { timing: 'EVERY_WEEK' },
            rounding: { unit: 1000, direction: 'UP' },
        });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({
                payType: 'MONTHLY',
                bpjsParticipant: true,
                bpjsEmployeeDeduction: dec(150_000),
            }),
        );
        mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([
            { employeeId: 'emp-1', amount: null },
        ]);
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-15', {
                actualHours: dec(8.5),
                overtimeHours: dec(0.5),
                dailyEarnings: dec(82500),
                overtimeEarnings: dec(8250),
                totalEarnings: dec(90750),
            }),
        ]);

        const result = await byDate();

        expect(result.totalEarnings).toBe(90750);
        expect(result.attendanceBonus).toBe(0);
        expect(result.roundingAdjustment).toBe(0);
        expect(result.bpjsDeduction).toBe(0);
        expect(result.netPay).toBe(90750);
    });
});

describe('PayrollService by date — attendance bonus', () => {
    const fullWeek = () => WORK_WEEK.map((date) => attendance(date));
    const asRecipient = (amount: number | null = null) =>
        mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([
            { employeeId: 'emp-1', amount },
        ]);

    it('adds the bonus for a recipient who was present enough days', async () => {
        storeRules({ attendanceBonus: bonusRule() });
        asRecipient();
        mockDb.attendanceRecord.findMany.mockResolvedValue(fullWeek());

        const result = await byDate();

        expect(result.attendanceBonus).toBe(50000);
        expect(result.attendanceBonusStatus).toBe('EARNED');
        expect(result.totalEarnings).toBe(528000);
        expect(result.grossPay).toBe(578000);
        expect(result.netPay).toBe(578000);
    });

    it('uses the personal amount of the recipient', async () => {
        storeRules({ attendanceBonus: bonusRule() });
        asRecipient(75000);
        mockDb.attendanceRecord.findMany.mockResolvedValue(fullWeek());

        expect((await byDate()).attendanceBonus).toBe(75000);
    });

    it('gives nothing to an employee who is not a recipient', async () => {
        storeRules({ attendanceBonus: bonusRule() });
        mockDb.attendanceRecord.findMany.mockResolvedValue(fullWeek());

        const result = await byDate();

        expect(result.attendanceBonus).toBe(0);
        expect(result.attendanceBonusStatus).toBe('NOT_RECIPIENT');
        expect(result.netPay).toBe(528000);
    });

    it('does not read the recipients while the bonus is off', async () => {
        mockDb.attendanceRecord.findMany.mockResolvedValue(fullWeek());

        const result = await byDate();

        expect(result.attendanceBonusStatus).toBe('DISABLED');
        expect(mockDb.employeeAttendanceBonus.findMany).not.toHaveBeenCalled();
    });

    it('counts sick leave only under the rule that allows it', async () => {
        const fiveDaysAndSickLeave = [
            ...WORK_WEEK.slice(0, 5).map((date) => attendance(date)),
            attendance('2026-07-18', {
                status: 'ON_LEAVE',
                clockInAt: null,
                clockOutAt: null,
                actualHours: null,
                dailyEarnings: dec(0),
                totalEarnings: dec(0),
            }),
        ];
        mockDb.leaveRequest.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                type: 'SICK',
                startDate: utc('2026-07-18'),
                endDate: utc('2026-07-18'),
            },
        ]);
        mockDb.attendanceRecord.findMany.mockResolvedValue(fiveDaysAndSickLeave);
        asRecipient();

        storeRules({ attendanceBonus: bonusRule({ leaveRule: 'STRICT' }) });
        const strict = await byDate();
        storeRules({
            attendanceBonus: bonusRule({ leaveRule: 'PAID_LEAVE_COUNTS' }),
        });
        const lenient = await byDate();

        expect(strict.attendanceBonusStatus).toBe('NOT_MET');
        expect(strict.attendanceBonus).toBe(0);
        expect(lenient.attendanceBonusStatus).toBe('EARNED');
        expect(lenient.attendanceBonus).toBe(50000);
        expect(
            lenient.days.find((d) => d.date === '2026-07-18'),
        ).toMatchObject({ status: 'PAID_LEAVE', leaveTypes: ['SICK'] });
    });

    it('forfeits the bonus for a late day only beyond the grace minutes', async () => {
        const withLateDay = [
            ...WORK_WEEK.slice(0, 5).map((date) => attendance(date)),
            attendance('2026-07-18', {
                clockInAt: new Date('2026-07-18T07:20:00+07:00'),
            }),
        ];
        mockDb.attendanceRecord.findMany.mockResolvedValue(withLateDay);
        asRecipient();

        storeRules({ attendanceBonus: bonusRule({ lateForfeits: true }) }, 10);
        const strict = await byDate();
        storeRules({ attendanceBonus: bonusRule({ lateForfeits: true }) }, 30);
        const withinGrace = await byDate();
        storeRules({ attendanceBonus: bonusRule({ lateForfeits: false }) }, 10);
        const lateAllowed = await byDate();

        expect(strict.attendanceBonusStatus).toBe('FORFEITED_LATE');
        expect(strict.attendanceBonus).toBe(0);
        expect(withinGrace.attendanceBonusStatus).toBe('EARNED');
        expect(lateAllowed.attendanceBonusStatus).toBe('EARNED');
    });
});

describe('PayrollService by date — rounding and BPJS', () => {
    it('rounds the total and reports the adjustment', async () => {
        storeRules({ rounding: { unit: 1000, direction: 'NEAREST' } });
        mockDb.attendanceRecord.findMany.mockResolvedValue(
            WORK_WEEK.slice(0, 3).map((date) =>
                attendance(date, {
                    actualHours: dec(7.97),
                    dailyEarnings: dec(87670),
                    totalEarnings: dec(87670),
                }),
            ),
        );

        const result = await byDate();

        expect(result.totalEarnings).toBe(263010);
        expect(result.grossPay).toBe(263000);
        expect(result.roundingAdjustment).toBe(-10);
        expect(result.netPay).toBe(263000);
    });

    it('EVERY_WEEK deducts a quarter of the monthly BPJS after rounding', async () => {
        storeRules({
            bpjs: { timing: 'EVERY_WEEK' },
            rounding: { unit: 1000, direction: 'UP' },
        });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({
                bpjsParticipant: true,
                bpjsEmployeeDeduction: dec(150_000),
            }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-13', {
                dailyEarnings: dec(87670),
                totalEarnings: dec(87670),
            }),
        ]);

        const result = await byDate();

        expect(result.isBpjsWeek).toBe(true);
        expect(result.bpjsDeduction).toBe(37500);
        expect(result.grossPay).toBe(88000);
        expect(result.netPay).toBe(50500);
    });
});

describe('PayrollService by date — days', () => {
    it('lists leave, missing and upcoming days of the week', async () => {
        vi.setSystemTime(new Date('2026-07-16T03:00:00.000Z')); // Kamis 16 Jul
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-13'),
        ]);
        mockDb.leaveRequest.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                type: 'PERMISSION',
                startDate: utc('2026-07-14'),
                endDate: utc('2026-07-14'),
            },
        ]);

        const result = await byDate();

        expect(result.days.map((d) => d.status)).toEqual([
            'PRESENT',
            'UNPAID_LEAVE',
            'NO_RECORD',
            'NO_RECORD',
            'UPCOMING',
            'UPCOMING',
            'UPCOMING',
        ]);
    });
});

describe('PayrollService.getWeeklyPayrollWeekForEmployee', () => {
    const forEmployee = (employeeId: string) =>
        PayrollService.getWeeklyPayrollWeekForEmployee(db, employeeId, IN_WEEK);

    it('returns the week of one employee without listing the others', async () => {
        storeRules({
            weekStartDay: 5,
            rounding: { unit: 1000, direction: 'UP' },
        });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-14'),
        ]);

        const week = await forEmployee('emp-1');

        expect(week.weekStart.toISOString()).toBe('2026-07-10T00:00:00.000Z');
        expect(week.weekEnd.toISOString()).toBe('2026-07-16T23:59:59.999Z');
        expect(week.policy.rounding.unit).toBe(1000);
        expect(week.rows).toHaveLength(1);
        expect(week.rows[0]).toMatchObject({
            employeeId: 'emp-1',
            netPay: 88000,
        });
        expect(mockDb.employee.findMany).not.toHaveBeenCalled();
        expect(
            mockDb.leaveRequest.findMany.mock.calls[0][0].where.employeeId,
        ).toEqual({ in: ['emp-1'] });
    });

    it('returns no row for an unknown employee instead of failing', async () => {
        mockDb.employee.findUnique.mockResolvedValue(null);

        const week = await forEmployee('ghost');

        expect(week.rows).toEqual([]);
        expect(week.weekStart.toISOString()).toBe('2026-07-13T00:00:00.000Z');
        expect(week.policy).toEqual(DEFAULT_WEEKLY_PAYROLL_POLICY);
    });

    it('still fails on an unexpected error', async () => {
        mockDb.attendanceRecord.findMany.mockRejectedValue(
            new Error('db down'),
        );

        await expect(forEmployee('emp-1')).rejects.toThrow('db down');
    });
});

describe('PayrollService.getAllWeeklyPayrollByDate', () => {
    it('loads the rules and the leave data once for all employees', async () => {
        storeRules({ weekStartDay: 5 });
        mockDb.employee.findMany.mockResolvedValue([
            { id: 'emp-1' },
            { id: 'emp-2' },
        ]);

        const week = await PayrollService.getAllWeeklyPayrollByDate(db, IN_WEEK);

        expect(week.weekStart.toISOString()).toBe('2026-07-10T00:00:00.000Z');
        expect(week.weekEnd.toISOString()).toBe('2026-07-16T23:59:59.999Z');
        expect(week.policy.weekStartDay).toBe(5);
        expect(week.rows).toHaveLength(2);
        expect(week.rows[1].weekStart).toEqual(week.weekStart);
        expect(mockDb.appSetting.findMany).toHaveBeenCalledTimes(1);
        expect(mockDb.leaveRequest.findMany).toHaveBeenCalledTimes(1);
        expect(
            mockDb.leaveRequest.findMany.mock.calls[0][0].where.employeeId,
        ).toEqual({ in: ['emp-1', 'emp-2'] });
        expect(mockDb.employee.findMany.mock.calls[0][0].where).toEqual({
            status: 'ACTIVE',
        });
    });

    it('still reports the week and the rules when there is no active employee', async () => {
        mockDb.employee.findMany.mockResolvedValue([]);

        const week = await PayrollService.getAllWeeklyPayrollByDate(db, IN_WEEK);

        expect(week.rows).toEqual([]);
        expect(week.weekStart.toISOString()).toBe('2026-07-13T00:00:00.000Z');
        expect(week.policy).toEqual(DEFAULT_WEEKLY_PAYROLL_POLICY);
        expect(mockDb.leaveRequest.findMany).not.toHaveBeenCalled();
    });
});

describe('PayrollService by date — kasbon', () => {
    const loanRow = (payments: unknown[] = []) => ({
        id: 'loan-1',
        employeeId: 'emp-1',
        loanNumber: 'KSB-1',
        status: 'ACTIVE',
        repaymentType: 'INSTALLMENT',
        date: utc('2026-06-01'),
        installmentAmount: dec(50_000),
        remainingBalance: dec(200_000),
        payments,
    });
    const recorded = {
        amount: dec(50_000),
        date: utc('2026-07-18'),
        payrollWeekStart: WEEK_START,
    };

    it('only suggests the instalment until HRD records it', async () => {
        const before = await byDate();
        mockDb.employeeLoan.findMany.mockResolvedValue([loanRow()]);

        const result = await byDate();

        expect(result.netPay).toBe(before.netPay);
        expect(result.loanDeduction).toBe(0);
        expect(result.loans).toEqual([
            expect.objectContaining({ loanId: 'loan-1', suggested: 50_000 }),
        ]);
    });

    it('takes the recorded deduction out of net pay, not gross pay', async () => {
        const before = await byDate();
        mockDb.employeeLoan.findMany.mockResolvedValue([loanRow([recorded])]);

        const result = await byDate();

        expect(result.grossPay).toBe(before.grossPay);
        expect(result.loanDeduction).toBe(50_000);
        expect(result.netPay).toBe(before.netPay - 50_000);
    });

    it('leaves monthly employees out of the weekly deduction', async () => {
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'MONTHLY' }),
        );
        mockDb.employeeLoan.findMany.mockResolvedValue([loanRow([recorded])]);

        expect(await byDate()).toMatchObject({ loanDeduction: 0, loans: [] });
    });
});

describe('PayrollService by date — overtime MANUAL', () => {
    const longDay = attendance('2026-07-15', {
        actualHours: dec(10),
        overtimeHours: dec(2),
        overtimeEarnings: dec(33000),
        totalEarnings: dec(121000),
    });

    it('pays only approved hours, capped by attendance, and shows paid hours', async () => {
        storeRules({ overtime: { source: 'MANUAL' } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            longDay,
            attendance('2026-07-16', {
                actualHours: dec(9),
                overtimeHours: dec(1),
                overtimeEarnings: dec(16500),
                totalEarnings: dec(104500),
            }),
        ]);
        mockDb.overtimeRequest.findMany.mockResolvedValue([
            { employeeId: 'emp-1', workDate: utc('2026-07-15'), hours: dec(1.5) },
            { employeeId: 'emp-1', workDate: utc('2026-07-16'), hours: dec(3) },
        ]);

        const result = await byDate();

        expect(mockDb.overtimeRequest.findMany).toHaveBeenCalledWith({
            where: {
                employeeId: { in: ['emp-1'] },
                status: 'APPROVED',
                workDate: { gte: WEEK_START, lte: expect.any(Date) },
            },
            select: { employeeId: true, workDate: true, hours: true },
        });
        expect(result.records.map((r) => r.overtimeHours)).toEqual([1.5, 1]);
        expect(result.records.map((r) => r.overtimeEarnings)).toEqual([
            24750, 16500,
        ]);
        expect(result.totalOvertimeHours).toBe(2.5);
        expect(result.totalOvertimeEarnings).toBe(41250);
        expect(result.totalEarnings).toBe(88000 * 2 + 41250);
        expect(result.days.find((d) => d.date === '2026-07-15')?.amount).toBe(
            112750,
        );
    });

    it('pays no overtime without an approved request', async () => {
        storeRules({ overtime: { source: 'MANUAL' } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([longDay]);

        const result = await byDate();

        expect(result.totalOvertimeHours).toBe(0);
        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.records[0].totalEarnings).toBe(88000);
    });

    it('AUTO keeps the attendance overtime and never reads overtime requests', async () => {
        mockDb.attendanceRecord.findMany.mockResolvedValue([longDay]);

        const result = await byDate();

        expect(result.totalOvertimeEarnings).toBe(33000);
        expect(result.records[0].totalEarnings).toBe(121000);
        expect(mockDb.overtimeRequest.findMany).not.toHaveBeenCalled();
    });

    it('does not apply approved overtime to a piece worker', async () => {
        storeRules({ overtime: { source: 'MANUAL' } });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([longDay]);
        mockDb.overtimeRequest.findMany.mockResolvedValue([
            { employeeId: 'emp-1', workDate: utc('2026-07-15'), hours: dec(2) },
        ]);

        const result = await byDate();

        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.totalEarnings).toBe(0);
    });
});

describe('PayrollService by date — overtime MANUAL, approved hours basis', () => {
    const eightHourDay = (overrides: Record<string, unknown> = {}) =>
        attendance('2026-07-15', {
            overtimeHours: dec(0),
            overtimeEarnings: dec(0),
            ...overrides,
        });
    const approve = (hours: number) =>
        mockDb.overtimeRequest.findMany.mockResolvedValue([
            { employeeId: 'emp-1', workDate: IN_WEEK, hours: dec(hours) },
        ]);
    const storeApprovedHours = () =>
        storeRules({
            overtime: { source: 'MANUAL', manualBasis: 'APPROVED_HOURS' },
        });

    it('pays the approved hour although attendance shows no overtime', async () => {
        storeApprovedHours();
        mockDb.attendanceRecord.findMany.mockResolvedValue([eightHourDay()]);
        approve(1);

        const result = await byDate();

        expect(result.records[0].overtimeEarnings).toBe(16500);
        expect(result.records[0].overtimeHours).toBe(1);
        expect(result.totalOvertimeHours).toBe(1);
        expect(result.totalOvertimeEarnings).toBe(16500);
        expect(result.days.find((d) => d.date === '2026-07-15')?.amount).toBe(
            88000 + 16500,
        );
    });

    it('keeps the attendance-capped result when the stored rule has no basis', async () => {
        storeRules({ overtime: { source: 'MANUAL' } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([eightHourDay()]);
        approve(1);

        const result = await byDate();

        expect(result.totalOvertimeHours).toBe(0);
        expect(result.totalOvertimeEarnings).toBe(0);
    });

    it('uses the default overtime rate when the snapshot rate is zero', async () => {
        storeApprovedHours();
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            eightHourDay({
                dailyRateSnapshot: dec(96000),
                overtimeRateSnapshot: dec(0),
            }),
        ]);
        approve(1);

        const result = await byDate();

        expect(result.records[0].overtimeEarnings).toBe(18000);
    });

    it('assumes an eight hour day for the default rate when the standard hours are missing', async () => {
        storeApprovedHours();
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            eightHourDay({
                dailyRateSnapshot: dec(96000),
                overtimeRateSnapshot: dec(0),
                standardDayHours: dec(0),
            }),
        ]);
        approve(2);

        const result = await byDate();

        expect(result.records[0].overtimeEarnings).toBe(36000);
    });

    it('pays nothing on a date where the employee was not present', async () => {
        storeApprovedHours();
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            eightHourDay({ status: 'ABSENT' }),
        ]);
        approve(1);

        const result = await byDate();

        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.totalOvertimeHours).toBe(0);
    });

    it('does not apply approved hours to a piece worker', async () => {
        storeApprovedHours();
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([eightHourDay()]);
        approve(1);

        const result = await byDate();

        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.totalEarnings).toBe(0);
    });
});

describe('PayrollService by date — piece work attendance rule', () => {
    const pieceExecution = (overrides: Record<string, unknown> = {}) => ({
        id: 'exec-1',
        startTime: new Date('2026-07-14T02:00:00.000Z'),
        quantityProduced: dec(100),
        pieceRateSnapshot: dec(150),
        pieceEarnings: dec(15000),
        pieceMachineType: 'RAFIA',
        ...overrides,
    });
    const pieceWorkerWithoutAttendance = (
        execution: Record<string, unknown> = pieceExecution(),
    ) => {
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([]);
        mockDb.productionExecution.findMany.mockResolvedValue([execution]);
    };

    it('does not pay an execution without attendance by default', async () => {
        pieceWorkerWithoutAttendance();

        const result = await byDate();

        expect(result.totalPieceEarnings).toBe(0);
        expect(result.totalKgPaid).toBe(0);
        expect(result.totalKgUnpaid).toBe(100);
        expect(result.netPay).toBe(0);
        expect(result.exceptions).toHaveLength(1);
        expect(result.exceptions[0]).toMatchObject({
            executionId: 'exec-1',
            paid: false,
            reason: 'NO_ATTENDANCE',
        });
    });

    it('treats rules saved before piece work existed like the default', async () => {
        const { pieceWork: _pieceWork, ...legacy } =
            DEFAULT_WEEKLY_PAYROLL_POLICY;
        mockDb.appSetting.findMany.mockResolvedValue([
            { key: WEEKLY_PAYROLL_POLICY_KEY, value: JSON.stringify(legacy) },
        ]);
        pieceWorkerWithoutAttendance();

        const result = await byDate();

        expect(result.totalPieceEarnings).toBe(0);
        expect(result.exceptions[0]?.reason).toBe('NO_ATTENDANCE');
    });

    it('pays a rated execution without attendance when attendance is not required', async () => {
        storeRules({ pieceWork: { requireAttendance: false } });
        pieceWorkerWithoutAttendance();

        const result = await byDate();

        expect(result.totalPieceEarnings).toBe(15000);
        expect(result.totalKgPaid).toBe(100);
        expect(result.totalKgUnpaid).toBe(0);
        expect(result.totalEarnings).toBe(15000);
        expect(result.grossPay).toBe(15000);
        expect(result.netPay).toBe(15000);
        expect(result.exceptions).toEqual([]);
        expect(result.pieceLines[0]).toMatchObject({
            executionId: 'exec-1',
            paid: true,
        });
        expect(result.days.find((d) => d.date === '2026-07-14')).toMatchObject({
            pieceEarnings: 15000,
            pieceKg: 100,
            amount: 15000,
        });
    });

    it('still pays nothing for an execution without a rate', async () => {
        storeRules({ pieceWork: { requireAttendance: false } });
        pieceWorkerWithoutAttendance(
            pieceExecution({ pieceRateSnapshot: null, pieceEarnings: null }),
        );

        const result = await byDate();

        expect(result.totalPieceEarnings).toBe(0);
        expect(result.totalKgUnpaid).toBe(100);
        expect(result.exceptions[0]).toMatchObject({
            paid: false,
            reason: 'RATE_MISSING',
        });
        // Kg yang tidak dibayar tidak ikut tampil di baris hari.
        expect(result.days.find((d) => d.date === '2026-07-14')).toMatchObject({
            pieceKg: 0,
            amount: 0,
        });
    });

    it('pays the same with attendance whichever way the rule is set', async () => {
        storeRules({ pieceWork: { requireAttendance: false } });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-14', {
                dailyEarnings: dec(0),
                totalEarnings: dec(0),
            }),
        ]);
        mockDb.productionExecution.findMany.mockResolvedValue([
            pieceExecution(),
        ]);

        const result = await byDate();

        expect(result.totalPieceEarnings).toBe(15000);
        expect(result.exceptions).toEqual([]);
    });

    it('does not make a daily employee earn without attendance', async () => {
        storeRules({ pieceWork: { requireAttendance: false } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([]);

        const result = await byDate();

        expect(result.totalEarnings).toBe(0);
        expect(result.netPay).toBe(0);
    });
});

describe('PayrollService by date — overtime tolerance and early arrival', () => {
    /** 07:00-15:00 shift, rate 16.500 per hour; times are real WIB instants. */
    const OVERTIME_RATE = 16500;
    const overtimeDay = (
        clockIn: string,
        clockOut: string,
        overtimeHours: number,
        date = '2026-07-15',
    ) =>
        attendance(date, {
            clockInAt: new Date(`${date}T${clockIn}+07:00`),
            clockOutAt: new Date(`${date}T${clockOut}+07:00`),
            actualHours: dec(8 + overtimeHours),
            overtimeHours: dec(overtimeHours),
            overtimeEarnings: dec(Math.round(overtimeHours * OVERTIME_RATE * 100) / 100),
            totalEarnings: dec(
                88000 + Math.round(overtimeHours * OVERTIME_RATE * 100) / 100,
            ),
        });
    const approve = (hours: number) =>
        mockDb.overtimeRequest.findMany.mockResolvedValue([
            { employeeId: 'emp-1', workDate: IN_WEEK, hours: dec(hours) },
        ]);

    it('AUTO zeroes a 10 minute overtime day at a tolerance of 10 and pays the plain wage', async () => {
        storeRules({ overtime: { source: 'AUTO', toleranceMinutes: 10 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('07:00:00', '15:10:00', 0.17),
        ]);

        const result = await byDate();

        expect(result.records[0]).toMatchObject({
            overtimeHours: 0,
            overtimeEarnings: 0,
            totalEarnings: 88000,
        });
        expect(result.totalOvertimeHours).toBe(0);
        expect(result.totalOvertimeEarnings).toBe(0);
        expect(result.days.find((d) => d.date === '2026-07-15')?.amount).toBe(
            88000,
        );
    });

    it('AUTO pays 11 minutes of overtime in full at a tolerance of 10', async () => {
        storeRules({ overtime: { source: 'AUTO', toleranceMinutes: 10 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('07:00:00', '15:11:00', 0.18),
        ]);

        const result = await byDate();

        expect(result.records[0]).toMatchObject({
            overtimeHours: 0.18,
            overtimeEarnings: 2970,
            totalEarnings: 90970,
        });
    });

    it('AUTO leaves the minutes before shift start out when early arrival is not counted', async () => {
        storeRules({
            overtime: { source: 'AUTO', earlyArrivalCountsAsOvertime: false },
        });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('06:50:00', '15:00:00', 0.17),
            overtimeDay('06:30:00', '15:20:00', 0.83, '2026-07-16'),
        ]);

        const result = await byDate();

        expect(result.records.map((r) => r.overtimeHours)).toEqual([0, 0.33]);
        expect(result.records.map((r) => r.overtimeEarnings)).toEqual([0, 5445]);
        expect(result.records[1].totalEarnings).toBe(88000 + 5445);
        expect(result.totalOvertimeEarnings).toBe(5445);
    });

    it('NONE shows the adjusted hours and still pays no overtime', async () => {
        storeRules({ overtime: { source: 'NONE', toleranceMinutes: 10 } });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('07:00:00', '15:10:00', 0.17),
            overtimeDay('07:00:00', '16:00:00', 1, '2026-07-16'),
        ]);

        const result = await byDate();

        expect(result.records.map((r) => r.overtimeHours)).toEqual([0, 1]);
        expect(result.totalOvertimeEarnings).toBe(0);
    });

    it('MANUAL attendance-capped caps the approved hours at the adjusted attendance hours', async () => {
        storeRules({
            overtime: {
                source: 'MANUAL',
                manualBasis: 'ATTENDANCE_CAPPED',
                earlyArrivalCountsAsOvertime: false,
            },
        });
        // 06:30-15:30 stored as 1 h overtime; 30 minutes of it are early arrival.
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('06:30:00', '15:30:00', 1),
        ]);
        approve(1);

        const result = await byDate();

        expect(result.records[0].overtimeHours).toBe(0.5);
        expect(result.records[0].overtimeEarnings).toBe(8250);
        expect(result.totalOvertimeEarnings).toBe(8250);
    });

    it('MANUAL attendance-capped pays nothing when the attendance overtime is within tolerance', async () => {
        storeRules({
            overtime: {
                source: 'MANUAL',
                manualBasis: 'ATTENDANCE_CAPPED',
                toleranceMinutes: 10,
            },
        });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('07:00:00', '15:10:00', 0.17),
        ]);
        approve(1);

        const result = await byDate();

        expect(result.totalOvertimeHours).toBe(0);
        expect(result.totalOvertimeEarnings).toBe(0);
    });

    it('MANUAL approved-hours pays the approved hours whatever the tolerance and early arrival rule', async () => {
        storeRules({
            overtime: {
                source: 'MANUAL',
                manualBasis: 'APPROVED_HOURS',
                toleranceMinutes: 120,
                earlyArrivalCountsAsOvertime: false,
            },
        });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('06:50:00', '15:00:00', 0.17),
        ]);
        approve(1);

        const result = await byDate();

        expect(result.records[0].overtimeHours).toBe(1);
        expect(result.records[0].overtimeEarnings).toBe(16500);
    });

    it('keeps the stored overtime for a piece worker, who is not under the weekly overtime rule', async () => {
        storeRules({ overtime: { source: 'AUTO', toleranceMinutes: 10 } });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            overtimeDay('07:00:00', '15:10:00', 0.17),
        ]);

        const result = await byDate();

        expect(result.records[0].overtimeHours).toBe(0.17);
    });
});

describe('PayrollService by date — cut off khusus (Jumat–Kamis, 25–29 Des 2026)', () => {
    const cutoff = {
        cutoffDate: '2026-12-29',
        minDaysPresent: 5,
        nextMinDaysPresent: null,
        bpjs: 'THIS_PERIOD' as const,
    };
    const DATES = [
        '2026-12-25',
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
        '2027-01-01',
        '2027-01-07',
    ];
    const forDate = (iso: string) =>
        PayrollService.getWeeklyPayrollByDate(db, 'emp-1', utc(iso));

    beforeEach(() => {
        vi.setSystemTime(new Date('2027-01-08T03:00:00.000Z'));
        mockDb.employee.findUnique.mockResolvedValue(
            employee({
                bpjsParticipant: true,
                bpjsEmployeeDeduction: dec(80_000),
            }),
        );
        mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([
            { employeeId: 'emp-1', amount: null },
        ]);
        mockDb.attendanceRecord.findMany.mockImplementation(
            async ({ where }) =>
                DATES.filter((d) => {
                    const day = utc(d);
                    return (
                        day >= where.workDate.gte && day <= where.workDate.lte
                    );
                }).map((d) => attendance(d)),
        );
    });

    const store = (overrides: StoredRules = {}) =>
        storeRules({
            weekStartDay: 5,
            attendanceBonus: bonusRule(),
            cutoffs: [cutoff],
            ...overrides,
        });

    it('pays only up to the cut-off with the special bonus requirement', async () => {
        store();
        const result = await forDate('2026-12-28');

        expect(result.days.map((d) => d.date)).toEqual(DATES.slice(0, 5));
        expect(result.totalDailyEarnings).toBe(5 * 88000);
        expect(result.attendanceBonus).toBe(50000);
        // Minggu biasanya (25–31 Des) memuat akhir bulan: BPJS tidak terlewat.
        expect(result.bpjsDeduction).toBe(80_000);
    });

    it('pays the remaining days once, in the next period, with the regular requirement', async () => {
        store();
        const result = await forDate('2026-12-30');

        expect(result.weekStart.toISOString()).toBe('2026-12-30T00:00:00.000Z');
        expect(result.weekEnd.toISOString()).toBe('2027-01-07T23:59:59.999Z');
        expect(result.days).toHaveLength(9);
        expect(result.totalDailyEarnings).toBe(4 * 88000);
        expect(result.attendanceBonusStatus).toBe('NOT_MET');
        expect(result.bpjsDeduction).toBe(0);
    });

    it('moves BPJS to 8–14 January with the second-week timing', async () => {
        store({ bpjs: { timing: 'SECOND_WEEK' } });

        expect((await forDate('2026-12-29')).bpjsDeduction).toBe(0);
        expect((await forDate('2027-01-07')).bpjsDeduction).toBe(0);
        expect((await forDate('2027-01-08')).bpjsDeduction).toBe(80_000);
    });
});
