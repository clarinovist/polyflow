import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    applyGrossRounding,
    describeAttendanceBonusShortfall,
    describeBpjsTiming,
    describeWeeklyPayrollPolicy,
    WEEKLY_PAYROLL_SECTION_LABELS,
    evaluateAttendanceBonus,
    BPJS_TIMINGS,
    parseWeeklyPayrollPolicy,
    parseWeeklyPayrollPolicyDetailed,
    resolveDailyWage,
    resolveOvertimePay,
    resolvePeriodBpjs,
    resolveWeeklyBpjs,
    weeklyPayrollPolicySchema,
    type AttendanceBonusDayInput,
    type DailyWageRecordInput,
    type WeeklyPayrollPolicy,
} from '../weekly-payroll-policy';
import { payWeekFor } from '../pay-period';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const endOfDay = (iso: string) => new Date(iso + 'T23:59:59.999Z');

function policyWith(
    overrides: Partial<WeeklyPayrollPolicy>,
): WeeklyPayrollPolicy {
    return { ...DEFAULT_WEEKLY_PAYROLL_POLICY, ...overrides };
}

describe('DEFAULT_WEEKLY_PAYROLL_POLICY', () => {
    it('mirrors the behaviour that existed before rules became selectable', () => {
        expect(DEFAULT_WEEKLY_PAYROLL_POLICY).toEqual({
            weekStartDay: 1,
            cutoffs: [],
            dailyWage: { mode: 'PRORATA', toleranceMinutes: 15 },
            overtime: {
                source: 'AUTO',
                manualBasis: 'ATTENDANCE_CAPPED',
                toleranceMinutes: 0,
                earlyArrivalCountsAsOvertime: true,
            },
            attendanceBonus: {
                enabled: false,
                defaultAmount: 0,
                minDaysPresent: 6,
                leaveRule: 'STRICT',
                lateForfeits: false,
                holidayCountsAsPresent: false,
            },
            sundayWork: { mode: 'NORMAL', effectiveFrom: null },
            bpjs: { timing: 'MONTH_END_WEEK' },
            rounding: { unit: 0, direction: 'NEAREST' },
            pieceWork: { requireAttendance: true },
        });
    });

    it('passes its own schema and cannot be mutated', () => {
        expect(
            weeklyPayrollPolicySchema.safeParse(DEFAULT_WEEKLY_PAYROLL_POLICY)
                .success,
        ).toBe(true);
        expect(Object.isFrozen(DEFAULT_WEEKLY_PAYROLL_POLICY)).toBe(true);
        expect(Object.isFrozen(DEFAULT_WEEKLY_PAYROLL_POLICY.rounding)).toBe(
            true,
        );
        expect(
            Object.isFrozen(DEFAULT_WEEKLY_PAYROLL_POLICY.attendanceBonus),
        ).toBe(true);
    });
});

describe('parseWeeklyPayrollPolicy', () => {
    it.each([null, undefined, '', 'not json', '[]', '42', 'null'])(
        'falls back to the default for %j',
        (raw) => {
            expect(parseWeeklyPayrollPolicy(raw)).toEqual(
                DEFAULT_WEEKLY_PAYROLL_POLICY,
            );
        },
    );

    it('round-trips a fully customised policy', () => {
        const custom: WeeklyPayrollPolicy = {
            weekStartDay: 5,
            cutoffs: [
                {
                    cutoffDate: '2026-12-29',
                    minDaysPresent: 5,
                    nextMinDaysPresent: null,
                    bpjs: 'NEXT_PERIOD',
                },
            ],
            dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 30 },
            overtime: {
                source: 'NONE',
                manualBasis: 'APPROVED_HOURS',
                toleranceMinutes: 10,
                earlyArrivalCountsAsOvertime: false,
            },
            attendanceBonus: {
                enabled: true,
                defaultAmount: 50000,
                minDaysPresent: 5,
                leaveRule: 'PAID_LEAVE_COUNTS',
                lateForfeits: true,
                holidayCountsAsPresent: true,
            },
            sundayWork: { mode: 'DOUBLE', effectiveFrom: '2026-12-21' },
            bpjs: { timing: 'EVERY_WEEK' },
            rounding: { unit: 1000, direction: 'DOWN' },
            pieceWork: { requireAttendance: false },
        };
        const parsed = parseWeeklyPayrollPolicyDetailed(JSON.stringify(custom));
        expect(parsed.policy).toEqual(custom);
        expect(parsed.invalidSections).toEqual([]);
    });

    it('uses the default for a section that is missing, without flagging it', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({ weekStartDay: 5 }),
        );
        expect(parsed.policy.weekStartDay).toBe(5);
        expect(parsed.policy.rounding).toEqual(
            DEFAULT_WEEKLY_PAYROLL_POLICY.rounding,
        );
        expect(parsed.invalidSections).toEqual([]);
    });

    it('resets only the invalid section and reports it', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                weekStartDay: 5,
                overtime: { source: 'FROM_A_NEWER_BUILD' },
                rounding: { unit: 500, direction: 'UP' },
            }),
        );
        expect(parsed.policy.weekStartDay).toBe(5);
        expect(parsed.policy.overtime).toEqual({
            source: 'AUTO',
            manualBasis: 'ATTENDANCE_CAPPED',
            toleranceMinutes: 0,
            earlyArrivalCountsAsOvertime: true,
        });
        expect(parsed.policy.rounding).toEqual({ unit: 500, direction: 'UP' });
        expect(parsed.invalidSections).toEqual(['overtime']);
    });

    it('reads a stored overtime rule without the tolerance keys as the defaults', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                overtime: { source: 'MANUAL', manualBasis: 'APPROVED_HOURS' },
            }),
        );

        expect(parsed.policy.overtime).toEqual({
            source: 'MANUAL',
            manualBasis: 'APPROVED_HOURS',
            toleranceMinutes: 0,
            earlyArrivalCountsAsOvertime: true,
        });
        expect(parsed.invalidSections).toEqual([]);
    });

    it('reads a stored overtime tolerance and early-arrival flag', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                overtime: {
                    source: 'AUTO',
                    toleranceMinutes: 10,
                    earlyArrivalCountsAsOvertime: false,
                },
            }),
        );

        expect(parsed.policy.overtime).toMatchObject({
            toleranceMinutes: 10,
            earlyArrivalCountsAsOvertime: false,
        });
    });

    it('resets the overtime section when the tolerance is above the cap', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                overtime: { source: 'AUTO', toleranceMinutes: 121 },
            }),
        );

        expect(parsed.policy.overtime).toEqual(
            DEFAULT_WEEKLY_PAYROLL_POLICY.overtime,
        );
        expect(parsed.invalidSections).toEqual(['overtime']);
    });

    it('reads a stored MANUAL rule without a basis as the attendance-capped basis', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({ overtime: { source: 'MANUAL' } }),
        );
        expect(parsed.policy.overtime).toEqual({
            source: 'MANUAL',
            manualBasis: 'ATTENDANCE_CAPPED',
            toleranceMinutes: 0,
            earlyArrivalCountsAsOvertime: true,
        });
        expect(parsed.invalidSections).toEqual([]);
    });

    it('keeps a stored approved-hours basis', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                overtime: { source: 'MANUAL', manualBasis: 'APPROVED_HOURS' },
            }),
        );
        expect(parsed.policy.overtime.manualBasis).toBe('APPROVED_HOURS');
        expect(parsed.invalidSections).toEqual([]);
    });

    it('flags the overtime section when the stored basis is unknown', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({
                overtime: { source: 'MANUAL', manualBasis: 'FROM_A_NEWER_BUILD' },
            }),
        );
        expect(parsed.policy.overtime).toEqual(
            DEFAULT_WEEKLY_PAYROLL_POLICY.overtime,
        );
        expect(parsed.invalidSections).toEqual(['overtime']);
    });

    it('reads a stored rule saved before piece work existed with the default, without flagging it', () => {
        const { pieceWork: _pieceWork, ...stored } =
            DEFAULT_WEEKLY_PAYROLL_POLICY;
        const parsed = parseWeeklyPayrollPolicyDetailed(JSON.stringify(stored));

        expect(parsed.policy.pieceWork).toEqual({ requireAttendance: true });
        expect(parsed.invalidSections).toEqual([]);
    });

    it('keeps a stored piece work rule that does not need attendance', () => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({ pieceWork: { requireAttendance: false } }),
        );

        expect(parsed.policy.pieceWork).toEqual({ requireAttendance: false });
        expect(parsed.invalidSections).toEqual([]);
    });

    it.each([
        ['a text value', { requireAttendance: 'no' }],
        ['a missing key', {}],
        ['not an object', 'REQUIRED'],
    ])('flags the piece work section for %s and falls back to the default', (_label, pieceWork) => {
        const parsed = parseWeeklyPayrollPolicyDetailed(
            JSON.stringify({ weekStartDay: 5, pieceWork }),
        );

        expect(parsed.policy.pieceWork).toEqual(
            DEFAULT_WEEKLY_PAYROLL_POLICY.pieceWork,
        );
        expect(parsed.policy.weekStartDay).toBe(5);
        expect(parsed.invalidSections).toEqual(['pieceWork']);
    });

    it('flags every section when the stored value is not an object', () => {
        expect(parseWeeklyPayrollPolicyDetailed('[1,2]').invalidSections).toHaveLength(
            9,
        );
    });
});

describe('weeklyPayrollPolicySchema', () => {
    const valid = DEFAULT_WEEKLY_PAYROLL_POLICY;

    it.each([
        ['weekStartDay 7', { ...valid, weekStartDay: 7 }],
        ['weekStartDay 1.5', { ...valid, weekStartDay: 1.5 }],
        [
            'tolerance 0',
            { ...valid, dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 0 } },
        ],
        [
            'tolerance above the cap',
            { ...valid, dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 241 } },
        ],
        [
            'minDaysPresent 8',
            {
                ...valid,
                attendanceBonus: { ...valid.attendanceBonus, minDaysPresent: 8 },
            },
        ],
        [
            'negative bonus',
            {
                ...valid,
                attendanceBonus: { ...valid.attendanceBonus, defaultAmount: -1 },
            },
        ],
        [
            'fractional bonus',
            {
                ...valid,
                attendanceBonus: { ...valid.attendanceBonus, defaultAmount: 0.5 },
            },
        ],
        ['rounding unit 250', { ...valid, rounding: { unit: 250, direction: 'UP' } }],
        ['unknown bpjs timing', { ...valid, bpjs: { timing: 'NEVER' } }],
        [
            'piece work attendance flag that is not a boolean',
            { ...valid, pieceWork: { requireAttendance: 'yes' } },
        ],
    ])('rejects %s', (_label, candidate) => {
        expect(weeklyPayrollPolicySchema.safeParse(candidate).success).toBe(
            false,
        );
    });

    it.each([
        ['overtime tolerance 121', 121],
        ['overtime tolerance -1', -1],
        ['overtime tolerance 1.5', 1.5],
    ])('rejects %s', (_label, toleranceMinutes) => {
        const candidate = {
            ...valid,
            overtime: { ...valid.overtime, toleranceMinutes },
        };
        expect(weeklyPayrollPolicySchema.safeParse(candidate).success).toBe(
            false,
        );
    });

    it('accepts the overtime tolerance bounds 0 and 120', () => {
        [0, 120].forEach((toleranceMinutes) => {
            const candidate = {
                ...valid,
                overtime: { ...valid.overtime, toleranceMinutes },
            };
            expect(weeklyPayrollPolicySchema.safeParse(candidate).success).toBe(
                true,
            );
        });
    });

    it('rejects an early-arrival flag that is not a boolean', () => {
        const candidate = {
            ...valid,
            overtime: { ...valid.overtime, earlyArrivalCountsAsOvertime: 'no' },
        };
        expect(weeklyPayrollPolicySchema.safeParse(candidate).success).toBe(
            false,
        );
    });

    it('drops keys it does not know', () => {
        const parsed = weeklyPayrollPolicySchema.parse({
            ...valid,
            somethingElse: true,
        });
        expect(parsed).toEqual(valid);
    });
});

describe('payWeekFor', () => {
    it('keeps the Monday–Sunday week by default', () => {
        const week = payWeekFor(utc('2026-12-15'), DEFAULT_WEEKLY_PAYROLL_POLICY);
        expect(week.weekStart.toISOString()).toBe('2026-12-14T00:00:00.000Z');
        expect(week.weekEnd.toISOString()).toBe('2026-12-20T23:59:59.999Z');
    });

    it('starts on the chosen day (Jumat–Kamis)', () => {
        const week = payWeekFor(utc('2026-12-15'), { weekStartDay: 5, cutoffs: [] });
        expect(week.weekStart.toISOString()).toBe('2026-12-11T00:00:00.000Z');
        expect(week.weekEnd.toISOString()).toBe('2026-12-17T23:59:59.999Z');
    });

    it('treats the start day itself as the first day of its week', () => {
        const week = payWeekFor(utc('2026-12-11'), { weekStartDay: 5, cutoffs: [] });
        expect(week.weekStart.toISOString()).toBe('2026-12-11T00:00:00.000Z');
    });

    it('supports a Sunday start across a year boundary', () => {
        const week = payWeekFor(utc('2027-01-01'), { weekStartDay: 0, cutoffs: [] });
        expect(week.weekStart.toISOString()).toBe('2026-12-27T00:00:00.000Z');
        expect(week.weekEnd.toISOString()).toBe('2027-01-02T23:59:59.999Z');
    });
});

describe('resolveDailyWage', () => {
    const base: DailyWageRecordInput = {
        status: 'PRESENT',
        actualHours: 7.97,
        plannedHours: 8,
        standardDayHours: 8,
        dailyRate: 88000,
        storedDailyEarnings: 87670,
        isOvertimeShift: false,
    };
    const prorata = { mode: 'PRORATA', toleranceMinutes: 15 } as const;
    const tolerance = { mode: 'TOLERANCE', toleranceMinutes: 15 } as const;
    const fullDay = { mode: 'FULL_DAY', toleranceMinutes: 15 } as const;

    it('PRORATA keeps the stored (hour-prorated) wage', () => {
        expect(resolveDailyWage(base, prorata)).toBe(87670);
    });

    it('FULL_DAY pays the whole shift wage', () => {
        expect(resolveDailyWage(base, fullDay)).toBe(88000);
        expect(
            resolveDailyWage(
                { ...base, actualHours: 4, storedDailyEarnings: 44000 },
                fullDay,
            ),
        ).toBe(88000);
    });

    it('TOLERANCE pays in full within the tolerance and prorata beyond it', () => {
        expect(resolveDailyWage(base, tolerance)).toBe(88000);
        expect(
            resolveDailyWage(
                { ...base, actualHours: 7.75, storedDailyEarnings: 85250 },
                tolerance,
            ),
        ).toBe(88000);
        expect(
            resolveDailyWage(
                { ...base, actualHours: 7.5, storedDailyEarnings: 82500 },
                tolerance,
            ),
        ).toBe(82500);
    });

    it('a full shift on a shorter-than-standard shift stays at its own ceiling', () => {
        expect(
            resolveDailyWage(
                {
                    ...base,
                    plannedHours: 7,
                    actualHours: 6.9,
                    storedDailyEarnings: 75900,
                },
                fullDay,
            ),
        ).toBe(77000);
    });

    it('never pays less than the stored wage', () => {
        expect(
            resolveDailyWage({ ...base, storedDailyEarnings: 90000 }, fullDay),
        ).toBe(90000);
    });

    it('keeps a second session on the same date at its hour-prorated wage', () => {
        const secondSession: DailyWageRecordInput = {
            ...base,
            isOvertimeShift: true,
            actualHours: 3,
            storedDailyEarnings: 33000,
        };

        expect(resolveDailyWage(secondSession, fullDay)).toBe(33000);
        expect(
            resolveDailyWage(
                {
                    ...secondSession,
                    actualHours: 7.9,
                    storedDailyEarnings: 86900,
                },
                tolerance,
            ),
        ).toBe(86900);
    });

    it.each([
        ['no clock-out yet', { actualHours: null, storedDailyEarnings: 0 }],
        ['zeroed implausible hours', { actualHours: 0, storedDailyEarnings: 0 }],
        ['more than 24 hours', { actualHours: 30, storedDailyEarnings: 0 }],
        ['an ABSENT record', { status: 'ABSENT', storedDailyEarnings: 0 }],
        ['an ON_LEAVE record', { status: 'ON_LEAVE', storedDailyEarnings: 0 }],
        ['no rate snapshot', { dailyRate: 0, storedDailyEarnings: 0 }],
        ['no planned hours', { plannedHours: 0, storedDailyEarnings: 0 }],
        ['no standard hours', { standardDayHours: 0, storedDailyEarnings: 0 }],
    ])('leaves %s unpaid under FULL_DAY', (_label, overrides) => {
        expect(
            resolveDailyWage(
                { ...base, ...overrides } as DailyWageRecordInput,
                fullDay,
            ),
        ).toBe(0);
    });
});

describe('resolveOvertimePay', () => {
    const rule = (source: 'AUTO' | 'NONE' | 'MANUAL') => ({
        ...DEFAULT_WEEKLY_PAYROLL_POLICY.overtime,
        source,
    });

    it('AUTO keeps the stored overtime pay, NONE pays nothing', () => {
        expect(resolveOvertimePay(6930, rule('AUTO'))).toBe(6930);
        expect(resolveOvertimePay(6930, rule('NONE'))).toBe(0);
    });

    it('MANUAL leaves the stored pay to the per-date allocation (0 here)', () => {
        expect(resolveOvertimePay(6930, rule('MANUAL'))).toBe(0);
    });
});

describe('evaluateAttendanceBonus', () => {
    const rule = {
        enabled: true,
        defaultAmount: 50000,
        minDaysPresent: 6,
        leaveRule: 'STRICT',
        lateForfeits: false,
        holidayCountsAsPresent: false,
    } as const;
    /** Tanggal hanya dipakai untuk mengenali libur di hari Minggu. */
    const WEEKDAY = '2026-07-13';
    const present = (n: number): AttendanceBonusDayInput[] =>
        Array.from({ length: n }, () => ({
            date: WEEKDAY,
            status: 'PRESENT',
            isLate: false,
        }));
    const recipient = { amount: null };

    it('pays the standard amount after enough present days', () => {
        expect(
            evaluateAttendanceBonus({
                rule,
                payType: 'DAILY',
                recipient,
                days: present(6),
            }),
        ).toEqual({ amount: 50000, status: 'EARNED', qualifyingDays: 6 });
    });

    it('pays the personal amount when the recipient has one', () => {
        expect(
            evaluateAttendanceBonus({
                rule,
                payType: 'PIECE',
                recipient: { amount: 75000 },
                days: present(7),
            }).amount,
        ).toBe(75000);
    });

    it('pays nothing while the rule is off', () => {
        expect(
            evaluateAttendanceBonus({
                rule: { ...rule, enabled: false },
                payType: 'DAILY',
                recipient,
                days: present(7),
            }),
        ).toMatchObject({ amount: 0, status: 'DISABLED' });
    });

    it.each([
        ['an employee who is not a recipient', 'DAILY', null],
        ['a monthly employee', 'MONTHLY', recipient],
        ['a recipient without any amount', 'DAILY', { amount: 0 }],
    ] as const)('pays nothing to %s', (_label, payType, who) => {
        expect(
            evaluateAttendanceBonus({
                rule,
                payType,
                recipient: who,
                days: present(7),
            }),
        ).toMatchObject({ amount: 0, status: 'NOT_RECIPIENT' });
    });

    it('needs the minimum number of days', () => {
        expect(
            evaluateAttendanceBonus({
                rule,
                payType: 'DAILY',
                recipient,
                days: present(5),
            }),
        ).toEqual({ amount: 0, status: 'NOT_MET', qualifyingDays: 5 });
    });

    it('counts leave only as far as the chosen leave rule allows', () => {
        const withLeave = (status: AttendanceBonusDayInput['status']) => [
            ...present(5),
            { date: WEEKDAY, status, isLate: false },
        ];
        const statusFor = (
            leaveRule: WeeklyPayrollPolicy['attendanceBonus']['leaveRule'],
            status: AttendanceBonusDayInput['status'],
        ) =>
            evaluateAttendanceBonus({
                rule: { ...rule, leaveRule },
                payType: 'DAILY',
                recipient,
                days: withLeave(status),
            }).status;

        expect(statusFor('STRICT', 'PAID_LEAVE')).toBe('NOT_MET');
        expect(statusFor('PAID_LEAVE_COUNTS', 'PAID_LEAVE')).toBe('EARNED');
        expect(statusFor('PAID_LEAVE_COUNTS', 'UNPAID_LEAVE')).toBe('NOT_MET');
        expect(statusFor('APPROVED_LEAVE_COUNTS', 'UNPAID_LEAVE')).toBe(
            'EARNED',
        );
        expect(statusFor('APPROVED_LEAVE_COUNTS', 'LEAVE')).toBe('NOT_MET');
        expect(statusFor('APPROVED_LEAVE_COUNTS', 'ABSENT')).toBe('NOT_MET');
        expect(statusFor('APPROVED_LEAVE_COUNTS', 'NO_RECORD')).toBe('NOT_MET');
    });

    it('is forfeited by a late day only when that rule is chosen', () => {
        const days: readonly AttendanceBonusDayInput[] = [
            ...present(5),
            { date: WEEKDAY, status: 'PRESENT', isLate: true },
        ];
        expect(
            evaluateAttendanceBonus({
                rule,
                payType: 'DAILY',
                recipient,
                days,
            }).status,
        ).toBe('EARNED');
        expect(
            evaluateAttendanceBonus({
                rule: { ...rule, lateForfeits: true },
                payType: 'DAILY',
                recipient,
                days,
            }),
        ).toEqual({ amount: 0, status: 'FORFEITED_LATE', qualifyingDays: 6 });
    });
});

describe('resolveWeeklyBpjs', () => {
    it('MONTH_END_WEEK deducts the full amount only in the week holding the month end', () => {
        expect(
            resolveWeeklyBpjs({
                timing: 'MONTH_END_WEEK',
                monthlyAmount: 150000,
                weekStart: utc('2026-07-27'),
                weekEnd: endOfDay('2026-08-02'),
            }),
        ).toEqual({ amount: 150000, isBpjsWeek: true });
        expect(
            resolveWeeklyBpjs({
                timing: 'MONTH_END_WEEK',
                monthlyAmount: 150000,
                weekStart: utc('2026-07-13'),
                weekEnd: endOfDay('2026-07-19'),
            }),
        ).toEqual({ amount: 0, isBpjsWeek: false });
    });

    it('uses the master amount as stored, like the calculation before the rules', () => {
        expect(
            resolveWeeklyBpjs({
                timing: 'MONTH_END_WEEK',
                monthlyAmount: -5000.004,
                weekStart: utc('2026-07-27'),
                weekEnd: endOfDay('2026-08-02'),
            }),
        ).toEqual({ amount: -5000, isBpjsWeek: true });
        expect(
            resolveWeeklyBpjs({
                timing: 'EVERY_WEEK',
                monthlyAmount: -5,
                weekStart: utc('2026-08-03'),
                weekEnd: endOfDay('2026-08-09'),
            }),
        ).toEqual({ amount: -1.25, isBpjsWeek: true });
    });

    it('EVERY_WEEK deducts a quarter in the first four weeks ending in a month', () => {
        const part = (end: string) =>
            resolveWeeklyBpjs({
                timing: 'EVERY_WEEK',
                monthlyAmount: 150000,
                weekStart: utc('2026-08-01'),
                weekEnd: endOfDay(end),
            });
        expect(part('2026-08-02')).toEqual({ amount: 37500, isBpjsWeek: true });
        expect(part('2026-08-23')).toEqual({ amount: 37500, isBpjsWeek: true });
        expect(part('2026-08-28')).toEqual({ amount: 37500, isBpjsWeek: true });
        expect(part('2026-08-30')).toEqual({ amount: 0, isBpjsWeek: false });
    });

    it('EVERY_WEEK adds up to exactly the monthly amount for every month and pay day', () => {
        const monthly = 100000.1;
        for (let month = 0; month < 12; month += 1) {
            for (let endWeekday = 0; endWeekday < 7; endWeekday += 1) {
                let total = 0;
                const lastDay = new Date(Date.UTC(2026, month + 1, 0)).getUTCDate();
                for (let day = 1; day <= lastDay; day += 1) {
                    const end = new Date(Date.UTC(2026, month, day, 23, 59, 59, 999));
                    if (end.getUTCDay() !== endWeekday) continue;
                    const start = new Date(Date.UTC(2026, month, day - 6));
                    total += resolveWeeklyBpjs({
                        timing: 'EVERY_WEEK',
                        monthlyAmount: monthly,
                        weekStart: start,
                        weekEnd: end,
                    }).amount;
                }
                expect(Math.round(total * 100) / 100).toBe(monthly);
            }
        }
    });

    it.each([
        0,
        Number.NaN,
        Number.POSITIVE_INFINITY,
    ])('deducts nothing for a monthly amount of %s', (monthlyAmount) => {
        expect(
            resolveWeeklyBpjs({
                timing: 'EVERY_WEEK',
                monthlyAmount,
                weekStart: utc('2026-08-03'),
                weekEnd: endOfDay('2026-08-09'),
            }).amount,
        ).toBe(0);
    });
});

describe('applyGrossRounding', () => {
    it('leaves the amount alone when rounding is off', () => {
        expect(
            applyGrossRounding(314200.5, { unit: 0, direction: 'UP' }),
        ).toEqual({ rounded: 314200.5, adjustment: 0 });
    });

    it.each([
        [314200, 1000, 'NEAREST', 314000, -200],
        [314500, 1000, 'NEAREST', 315000, 500],
        [314200, 1000, 'UP', 315000, 800],
        [314900, 1000, 'DOWN', 314000, -900],
        [314200, 500, 'UP', 314500, 300],
        [314200, 500, 'NEAREST', 314000, -200],
        [87670.5, 100, 'NEAREST', 87700, 29.5],
        [87670.5, 100, 'DOWN', 87600, -70.5],
        [314000, 1000, 'UP', 314000, 0],
        [314000, 1000, 'DOWN', 314000, 0],
    ] as const)(
        'rounds %s to a multiple of %s (%s) → %s',
        (amount, unit, direction, rounded, adjustment) => {
            expect(applyGrossRounding(amount, { unit, direction })).toEqual({
                rounded,
                adjustment,
            });
        },
    );

    it('is not thrown off by floating point noise', () => {
        expect(
            applyGrossRounding(88000 * 3 + 0.1 + 0.2 - 0.3, {
                unit: 1000,
                direction: 'UP',
            }).rounded,
        ).toBe(264000);
    });

    it.each([0, -1500])('does not round %s', (amount) => {
        expect(
            applyGrossRounding(amount, { unit: 1000, direction: 'UP' }),
        ).toEqual({ rounded: amount, adjustment: 0 });
    });
});

describe('describeWeeklyPayrollPolicy', () => {
    it('summarises the default rules in plain Indonesian', () => {
        const lines = describeWeeklyPayrollPolicy(DEFAULT_WEEKLY_PAYROLL_POLICY);
        expect(lines).toEqual([
            'Minggu gajian Senin–Minggu',
            'Upah harian dihitung sesuai jam kerja',
            'Lembur dihitung otomatis dari jam absensi',
            'Borongan dibayar hanya bila ada absensi hadir di tanggal produksi',
            'Premi hadir tidak aktif',
            'BPJS dipotong sebulan sekali di minggu yang memuat akhir bulan',
            'Total tidak dibulatkan',
        ]);
    });

    it('summarises customised rules', () => {
        const lines = describeWeeklyPayrollPolicy(
            policyWith({
                weekStartDay: 5,
                dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 20 },
                overtime: {
                    ...DEFAULT_WEEKLY_PAYROLL_POLICY.overtime,
                    source: 'NONE',
                },
                attendanceBonus: {
                    enabled: true,
                    defaultAmount: 50000,
                    minDaysPresent: 6,
                    leaveRule: 'PAID_LEAVE_COUNTS',
                    lateForfeits: true,
                    holidayCountsAsPresent: false,
                },
                bpjs: { timing: 'EVERY_WEEK' },
                rounding: { unit: 1000, direction: 'DOWN' },
                pieceWork: { requireAttendance: false },
            }),
        );
        expect(lines).toEqual([
            'Minggu gajian Jumat–Kamis',
            'Upah harian tetap penuh bila kekurangan jam paling banyak 20 menit',
            'Lembur tidak dihitung otomatis',
            'Borongan dibayar sesuai hasil produksi, tanpa melihat absensi',
            'Premi hadir Rp 50.000 bila hadir minimal 6 hari (cuti dan sakit dihitung hadir; telat menghanguskan)',
            'BPJS dipotong seperempat tiap minggu, empat kali sebulan',
            'Total dibulatkan ke bawah ke kelipatan Rp 1.000',
        ]);
    });
});

describe('describeWeeklyPayrollPolicy — overtime line', () => {
    const overtimeLine = (overtime: WeeklyPayrollPolicy['overtime']) =>
        describeWeeklyPayrollPolicy(policyWith({ overtime }))[2];

    it.each([
        [
            'AUTO',
            'ATTENDANCE_CAPPED',
            'Lembur dihitung otomatis dari jam absensi',
        ],
        [
            'AUTO',
            'APPROVED_HOURS',
            'Lembur dihitung otomatis dari jam absensi',
        ],
        [
            'NONE',
            'APPROVED_HOURS',
            'Lembur tidak dihitung otomatis',
        ],
        [
            'MANUAL',
            'ATTENDANCE_CAPPED',
            'Lembur hanya yang disetujui HRD, paling banyak sebesar jam lembur di absensi',
        ],
        [
            'MANUAL',
            'APPROVED_HOURS',
            'Lembur dibayar sesuai jam yang disetujui HRD',
        ],
    ] as const)('%s + %s → %s', (source, manualBasis, expected) => {
        expect(
            overtimeLine({
                ...DEFAULT_WEEKLY_PAYROLL_POLICY.overtime,
                source,
                manualBasis,
            }),
        ).toBe(expected);
    });

    const autoRule = DEFAULT_WEEKLY_PAYROLL_POLICY.overtime;

    it('mentions the tolerance when one is set', () => {
        expect(overtimeLine({ ...autoRule, toleranceMinutes: 10 })).toBe(
            'Lembur dihitung otomatis dari jam absensi; lembur sampai 10 menit tidak dihitung',
        );
    });

    it('mentions that early arrival is not counted when the option is off', () => {
        expect(
            overtimeLine({ ...autoRule, earlyArrivalCountsAsOvertime: false }),
        ).toBe(
            'Lembur dihitung otomatis dari jam absensi; datang lebih awal tidak dihitung lembur',
        );
    });

    it('mentions both extras, tolerance first', () => {
        expect(
            overtimeLine({
                ...autoRule,
                source: 'NONE',
                toleranceMinutes: 15,
                earlyArrivalCountsAsOvertime: false,
            }),
        ).toBe(
            'Lembur tidak dihitung otomatis; lembur sampai 15 menit tidak dihitung; datang lebih awal tidak dihitung lembur',
        );
    });
});

describe('describeAttendanceBonusShortfall', () => {
    it.each([
        ['FORFEITED_LATE', 'Hangus karena telat'],
        ['NOT_MET', 'Syarat hadir belum terpenuhi'],
        ['EARNED', null],
        ['NOT_RECIPIENT', null],
        ['DISABLED', null],
    ] as const)('%s → %j', (status, expected) => {
        expect(describeAttendanceBonusShortfall(status)).toBe(expected);
    });
});

describe('describeBpjsTiming', () => {
    it('words both timings', () => {
        expect(describeBpjsTiming('MONTH_END_WEEK')).toBe(
            'BPJS dipotong sebulan sekali di minggu yang memuat akhir bulan',
        );
        expect(describeBpjsTiming('EVERY_WEEK')).toBe(
            'BPJS dipotong seperempat tiap minggu, empat kali sebulan',
        );
    });
});

describe('WEEKLY_PAYROLL_SECTION_LABELS', () => {
    it('names every section of the rules', () => {
        expect(Object.keys(WEEKLY_PAYROLL_SECTION_LABELS).sort()).toEqual(
            Object.keys(DEFAULT_WEEKLY_PAYROLL_POLICY).sort(),
        );
    });
});

describe('BPJS timing SECOND_WEEK', () => {
    const FRIDAY_WEEK = { weekStartDay: 5, cutoffs: [] };
    const deducted = (iso: string) =>
        resolveWeeklyBpjs({
            timing: 'SECOND_WEEK',
            monthlyAmount: 80_000,
            ...payWeekFor(utc(iso), FRIDAY_WEEK),
        });

    it('deducts the full amount only in the week ending on day 8–14', () => {
        expect(deducted('2026-12-31')).toEqual({ amount: 0, isBpjsWeek: false });
        expect(deducted('2027-01-07')).toEqual({ amount: 0, isBpjsWeek: false });
        expect(deducted('2027-01-14')).toEqual({
            amount: 80_000,
            isBpjsWeek: true,
        });
        expect(deducted('2027-01-21').amount).toBe(0);
    });
});

describe('resolvePeriodBpjs with cut-offs', () => {
    const cut = (cutoffDate: string, bpjs: 'THIS_PERIOD' | 'NEXT_PERIOD') => ({
        cutoffDate,
        minDaysPresent: null,
        nextMinDaysPresent: null,
        bpjs,
    });
    const total = (policy: WeeklyPayrollPolicy) => {
        let sum = 0;
        let day = utc('2026-11-06');
        while (day < utc('2027-03-05')) {
            const period = payWeekFor(day, policy);
            sum += resolvePeriodBpjs({
                policy,
                monthlyAmount: 100_001,
                ...period,
            }).amount;
            day = new Date(period.weekEnd.getTime() + 1);
        }
        return Math.round(sum * 100) / 100;
    };

    it.each(BPJS_TIMINGS)('never skips or doubles a deduction (%s)', (timing) => {
        const base = {
            ...DEFAULT_WEEKLY_PAYROLL_POLICY,
            weekStartDay: 5,
            bpjs: { timing },
        };
        const expected = total(base);
        for (const bpjs of ['THIS_PERIOD', 'NEXT_PERIOD'] as const) {
            const cutoffs = [
                cut('2026-12-29', bpjs),
                cut('2027-01-05', bpjs),
                cut('2027-01-26', bpjs),
            ];
            expect(total({ ...base, cutoffs })).toBe(expected);
        }
    });
});
