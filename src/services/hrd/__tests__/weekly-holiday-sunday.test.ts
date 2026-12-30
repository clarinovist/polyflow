import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PayrollService } from '../payroll-service';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    WEEKLY_PAYROLL_POLICY_KEY,
    describeWeeklyPayrollPolicy,
    parseWeeklyPayrollPolicyDetailed,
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
    employeeSalaryHistory: { findMany: vi.fn() },
};
const db = mockDb as never;

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
/** Senin 20 Jul 2026 10.00 WIB: minggu 13–19 Jul sudah lewat seluruhnya. */
const AFTER_THE_WEEK = new Date('2026-07-20T03:00:00.000Z');
const IN_WEEK = utc('2026-07-15');
const SATURDAY = '2026-07-18';
const SUNDAY = '2026-07-19';
const FIVE_DAYS = [
    '2026-07-13',
    '2026-07-14',
    '2026-07-15',
    '2026-07-16',
    '2026-07-17',
];
const WAGE = 88000;

function employee(overrides: Record<string, unknown> = {}) {
    return {
        id: 'emp-1',
        name: 'Karyawan Uji',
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
        dailyRateSnapshot: dec(WAGE),
        overtimeRateSnapshot: dec(16500),
        dailyEarnings: dec(WAGE),
        overtimeEarnings: dec(0),
        totalEarnings: dec(WAGE),
        workShift: { name: 'Shift I', startTime: '07:00' },
        ...overrides,
    };
}

function holiday(date: string, isPaid = true, name = 'Libur bersama') {
    return {
        employeeId: 'emp-1',
        date: utc(date),
        dailyRateSnapshot: dec(WAGE),
        holiday: { name, isPaid },
    };
}

function storeRules(overrides: Partial<WeeklyPayrollPolicy>) {
    mockDb.appSetting.findMany.mockResolvedValue([
        {
            key: WEEKLY_PAYROLL_POLICY_KEY,
            value: JSON.stringify({
                ...DEFAULT_WEEKLY_PAYROLL_POLICY,
                ...overrides,
            }),
        },
    ]);
}

const doubleSunday = (
    effectiveFrom: string,
): WeeklyPayrollPolicy['sundayWork'] => ({ mode: 'DOUBLE', effectiveFrom });

const bonusRule = (
    holidayCountsAsPresent: boolean,
    leaveRule: WeeklyPayrollPolicy['attendanceBonus']['leaveRule'] = 'STRICT',
): WeeklyPayrollPolicy['attendanceBonus'] => ({
    enabled: true,
    defaultAmount: 50000,
    minDaysPresent: 6,
    leaveRule,
    lateForfeits: false,
    holidayCountsAsPresent,
});

const run = () => PayrollService.getWeeklyPayrollByDate(db, 'emp-1', IN_WEEK);

const dayOf = async (date: string) => {
    const payroll = await run();
    const day = payroll.days.find((d) => d.date === date);
    if (!day) throw new Error(`no day ${date}`);
    return { payroll, day };
};

const sumAmounts = (days: readonly { amount: number }[]) =>
    days.reduce((total, d) => total + d.amount, 0);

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
    mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([
        { employeeId: 'emp-1', amount: null },
    ]);
    mockDb.overtimeRequest.findMany.mockResolvedValue([]);
    mockDb.companyHolidayEmployee.findMany.mockResolvedValue([]);
    mockDb.employeeSalaryHistory.findMany.mockResolvedValue([]);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('aturan tersimpan sebelum ada libur dan Minggu 2x', () => {
    const OLD_STORED =
        '{"weekStartDay":5,"dailyWage":{"mode":"TOLERANCE","toleranceMinutes":15},"overtime":{"source":"MANUAL","manualBasis":"APPROVED_HOURS","toleranceMinutes":10,"earlyArrivalCountsAsOvertime":false},"attendanceBonus":{"enabled":true,"defaultAmount":50000,"minDaysPresent":6,"leaveRule":"STRICT","lateForfeits":false},"bpjs":{"timing":"MONTH_END_WEEK"},"rounding":{"unit":500,"direction":"UP"},"pieceWork":{"requireAttendance":false}}';

    it('tetap terbaca utuh dan memakai bawaan untuk kunci baru', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(OLD_STORED);
        const stored = JSON.parse(OLD_STORED);

        expect(parsed.invalidSections).toEqual([]);
        expect(parsed.policy).toEqual({
            ...stored,
            cutoffs: [],
            attendanceBonus: {
                ...stored.attendanceBonus,
                holidayCountsAsPresent: false,
            },
            sundayWork: { mode: 'NORMAL', effectiveFrom: null },
        });
    });

    it.each([null, '2026-02-30', '19/07/2026', ''])(
        'menolak Minggu 2x dengan tanggal mulai %j',
        (effectiveFrom) => {
            const parsed = parseWeeklyPayrollPolicyDetailed(
                JSON.stringify({
                    sundayWork: { mode: 'DOUBLE', effectiveFrom },
                }),
            );

            expect(parsed.invalidSections).toEqual(['sundayWork']);
            expect(parsed.policy.sundayWork.mode).toBe('NORMAL');
        },
    );

    it('meringkas aturan baru hanya bila dipakai', () => {
        const lines = describeWeeklyPayrollPolicy({
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            sundayWork: doubleSunday('2026-07-13'),
            attendanceBonus: bonusRule(true),
        });

        expect(lines.join(' | ')).toContain('sejak 13 Jul 2026 dibayar 2x');
        expect(lines.join(' | ')).toContain('libur perusahaan dihitung hadir');
        expect(
            describeWeeklyPayrollPolicy(DEFAULT_WEEKLY_PAYROLL_POLICY),
        ).toHaveLength(7);
    });
});

describe('libur perusahaan', () => {
    it('dimuat dengan satu query untuk minggu gajian', async () => {
        await PayrollService.getAllWeeklyPayrollByDate(db, IN_WEEK);

        expect(mockDb.companyHolidayEmployee.findMany).toHaveBeenCalledTimes(1);
        const args = mockDb.companyHolidayEmployee.findMany.mock.calls[0][0];
        expect(args.where.employeeId).toEqual({ in: ['emp-1'] });
        expect(args.where.date.gte).toEqual(utc('2026-07-13'));
    });

    it('dibayar satu upah harian dan masuk semua total', async () => {
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-13'),
        ]);
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-14'),
        ]);

        const { payroll, day } = await dayOf('2026-07-14');

        expect(day).toMatchObject({
            status: 'HOLIDAY',
            holidayName: 'Libur bersama',
            holidayPay: WAGE,
            amount: WAGE,
        });
        expect(payroll.totalHolidayPay).toBe(WAGE);
        expect(payroll.totalDailyEarnings).toBe(2 * WAGE);
        expect(payroll.totalEarnings).toBe(2 * WAGE);
        expect(payroll.netPay).toBe(2 * WAGE);
        expect(sumAmounts(payroll.days)).toBe(payroll.totalEarnings);
    });

    it('tidak dibayar bila liburnya tanpa upah', async () => {
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-14', false),
        ]);

        const { payroll, day } = await dayOf('2026-07-14');

        expect(day.status).toBe('HOLIDAY');
        expect(day.holidayPay).toBe(0);
        expect(payroll.totalEarnings).toBe(0);
    });

    it('kalah oleh hadir: upah kerja biasa saja', async () => {
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-14'),
        ]);
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-14'),
        ]);

        const { payroll, day } = await dayOf('2026-07-14');

        expect(day).toMatchObject({
            status: 'PRESENT',
            holidayName: null,
            holidayPay: 0,
        });
        expect(payroll.totalEarnings).toBe(WAGE);
    });

    it('mengalahkan izin dan alpa', async () => {
        mockDb.leaveRequest.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                type: 'SICK',
                startDate: utc('2026-07-14'),
                endDate: utc('2026-07-14'),
            },
        ]);
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance('2026-07-15', {
                status: 'ABSENT',
                clockInAt: null,
                clockOutAt: null,
                actualHours: null,
                dailyEarnings: dec(0),
                totalEarnings: dec(0),
            }),
        ]);
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-14'),
            holiday('2026-07-15'),
        ]);

        const payroll = await run();

        expect(payroll.days.slice(1, 3).map((d) => d.status)).toEqual([
            'HOLIDAY',
            'HOLIDAY',
        ]);
        expect(payroll.daysAbsent).toBe(0);
    });

    it('diabaikan sebelum tanggal masuk', async () => {
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ joinDate: utc('2026-07-15') }),
        );
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-14'),
        ]);

        const { day } = await dayOf('2026-07-14');

        expect(day.status).not.toBe('HOLIDAY');
        expect(day.holidayPay).toBe(0);
    });

    it('libur besok belum dihitung', async () => {
        vi.setSystemTime(new Date('2026-07-15T03:00:00.000Z'));
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday('2026-07-16'),
        ]);

        const { day } = await dayOf('2026-07-16');

        expect(day.status).toBe('UPCOMING');
        expect(day.holidayPay).toBe(0);
    });

    it.each(['PIECE', 'MONTHLY'])(
        'tidak menambah uang untuk karyawan %s',
        async (payType) => {
            mockDb.employee.findUnique.mockResolvedValue(
                employee({ payType }),
            );
            mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
                holiday('2026-07-14'),
            ]);

            const { payroll, day } = await dayOf('2026-07-14');

            expect(day.status).toBe('HOLIDAY');
            expect(day.holidayPay).toBe(0);
            expect(payroll.totalHolidayPay).toBe(0);
            expect(payroll.totalEarnings).toBe(0);
        },
    );
});

describe('kerja hari Minggu 2x', () => {
    const sundayShift = () =>
        attendance(SUNDAY, {
            overtimeHours: dec(1),
            overtimeEarnings: dec(16500),
            totalEarnings: dec(WAGE + 16500),
        });

    it('mengalikan upah harian tepat mulai tanggal berlaku, lembur tidak', async () => {
        storeRules({ sundayWork: doubleSunday(SUNDAY) });
        mockDb.attendanceRecord.findMany.mockResolvedValue([sundayShift()]);

        const { payroll, day } = await dayOf(SUNDAY);

        expect(day).toMatchObject({
            isSundayDouble: true,
            dailyWage: 2 * WAGE,
            overtimePay: 16500,
        });
        expect(payroll.records[0].totalEarnings).toBe(2 * WAGE + 16500);
        expect(payroll.totalEarnings).toBe(2 * WAGE + 16500);
    });

    it('tidak berlaku sehari sebelum tanggal mulai', async () => {
        storeRules({ sundayWork: doubleSunday('2026-07-20') });
        mockDb.attendanceRecord.findMany.mockResolvedValue([sundayShift()]);

        const { payroll, day } = await dayOf(SUNDAY);

        expect(day.isSundayDouble).toBe(false);
        expect(payroll.totalEarnings).toBe(WAGE + 16500);
    });

    it('tidak mengubah hari selain Minggu', async () => {
        storeRules({ sundayWork: doubleSunday('2026-07-01') });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance(SATURDAY),
        ]);

        const { day } = await dayOf(SATURDAY);

        expect(day).toMatchObject({ isSundayDouble: false, dailyWage: WAGE });
    });

    it('berlaku setelah aturan upah harian, termasuk sesi kedua', async () => {
        storeRules({
            sundayWork: doubleSunday(SUNDAY),
            dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 },
        });
        mockDb.attendanceRecord.findMany.mockResolvedValue([
            attendance(SUNDAY, {
                actualHours: dec(7),
                dailyEarnings: dec(77000),
                totalEarnings: dec(77000),
            }),
            attendance(SUNDAY, {
                isOvertimeShift: true,
                actualHours: dec(2),
                dailyEarnings: dec(22000),
                totalEarnings: dec(22000),
            }),
        ]);

        const { payroll, day } = await dayOf(SUNDAY);

        expect(day.dailyWage).toBe(2 * WAGE + 2 * 22000);
        expect(sumAmounts(payroll.days)).toBe(payroll.totalEarnings);
    });

    it('tidak berlaku untuk borongan', async () => {
        storeRules({
            sundayWork: doubleSunday(SUNDAY),
            pieceWork: { requireAttendance: true },
        });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'PIECE' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([sundayShift()]);

        const { payroll, day } = await dayOf(SUNDAY);

        expect(day.isSundayDouble).toBe(false);
        expect(payroll.totalEarnings).toBe(0);
    });

    it('tidak berlaku untuk karyawan bulanan', async () => {
        storeRules({ sundayWork: doubleSunday(SUNDAY) });
        mockDb.employee.findUnique.mockResolvedValue(
            employee({ payType: 'MONTHLY' }),
        );
        mockDb.attendanceRecord.findMany.mockResolvedValue([sundayShift()]);

        const { day } = await dayOf(SUNDAY);

        expect(day.isSundayDouble).toBe(false);
        expect(day.dailyWage).toBe(WAGE);
    });
});

describe('premi hadir dengan libur perusahaan', () => {
    const fiveDays = () => FIVE_DAYS.map((date) => attendance(date));

    it('5 hadir + 1 libur = premi', async () => {
        storeRules({ attendanceBonus: bonusRule(true) });
        mockDb.attendanceRecord.findMany.mockResolvedValue(fiveDays());
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday(SATURDAY, false),
        ]);

        expect((await run()).attendanceBonus).toBe(50000);
    });

    it('tanpa pilihan itu libur tidak dihitung', async () => {
        storeRules({ attendanceBonus: bonusRule(false) });
        mockDb.attendanceRecord.findMany.mockResolvedValue(fiveDays());
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday(SATURDAY),
        ]);

        expect((await run()).attendanceBonusStatus).toBe('NOT_MET');
    });

    it('libur di hari Minggu tidak dihitung', async () => {
        storeRules({ attendanceBonus: bonusRule(true) });
        mockDb.attendanceRecord.findMany.mockResolvedValue(fiveDays());
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
            holiday(SUNDAY),
        ]);

        expect((await run()).attendanceBonusStatus).toBe('NOT_MET');
    });

    it('0 hadir + 6 libur = tidak', async () => {
        storeRules({ attendanceBonus: bonusRule(true) });
        mockDb.companyHolidayEmployee.findMany.mockResolvedValue(
            [...FIVE_DAYS, SATURDAY].map((date) => holiday(date)),
        );

        expect((await run()).attendanceBonusStatus).toBe('NOT_MET');
    });

    it.each([false, true])(
        'izin yang dihitung hadir tidak hilang karena libur (libur dihitung: %s)',
        async (isHolidayCounted) => {
            storeRules({
                attendanceBonus: bonusRule(
                    isHolidayCounted,
                    'APPROVED_LEAVE_COUNTS',
                ),
            });
            mockDb.attendanceRecord.findMany.mockResolvedValue(
                fiveDays().slice(1),
            );
            mockDb.leaveRequest.findMany.mockResolvedValue([
                {
                    employeeId: 'emp-1',
                    type: 'SICK',
                    startDate: utc(SATURDAY),
                    endDate: utc(SATURDAY),
                },
            ]);
            mockDb.companyHolidayEmployee.findMany.mockResolvedValue([
                holiday(SATURDAY),
            ]);

            // 4 hadir + 1 izin di tanggal libur = 5 hari, bukan 6.
            const week = await run();
            expect(week.attendanceBonusStatus).toBe('NOT_MET');

            mockDb.attendanceRecord.findMany.mockResolvedValue(fiveDays());
            expect((await run()).attendanceBonusStatus).toBe('EARNED');
        },
    );

    it('minggu penuh izin tanpa libur tidak berubah oleh pilihan itu', async () => {
        storeRules({
            attendanceBonus: bonusRule(true, 'APPROVED_LEAVE_COUNTS'),
        });
        mockDb.leaveRequest.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                type: 'SICK',
                startDate: utc('2026-07-13'),
                endDate: utc(SATURDAY),
            },
        ]);

        expect((await run()).attendanceBonusStatus).toBe('EARNED');
    });
});
