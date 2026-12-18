import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

vi.mock('@/lib/config/logger', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
    DEFAULT_OVERTIME_RULE,
    applyOvertimeRule,
    readOvertimeRule,
    type OvertimeRule,
    type OvertimeRuleInput,
} from '../overtime-rule';
import {
    calcActualHours,
    calcOvertimeHours,
    calcPlannedHours,
} from '../shift-window';

const OVERTIME_RATE = 10_000;
const WORK_DAY = '2026-12-14';
const NEXT_DAY = '2026-12-15';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** WIB wall-clock time on a calendar day as a real instant. */
const wib = (time: string, day: string = WORK_DAY) =>
    new Date(`${day}T${time}+07:00`);

interface ShiftDay {
    clockIn: Date | null;
    clockOut: Date;
    start?: string;
    end?: string;
    isOvertimeShift?: boolean;
    workDay?: string;
}

/** Stored (raw) values built with the same functions the app writes with. */
function storedInput({
    clockIn,
    clockOut,
    start = '07:00',
    end = '15:00',
    isOvertimeShift = false,
    workDay = WORK_DAY,
}: ShiftDay): OvertimeRuleInput {
    const planned = calcPlannedHours(start, end) as number;
    const actual = clockIn ? calcActualHours(clockIn, clockOut) : planned;
    const overtimeHours = calcOvertimeHours(actual, planned);
    return {
        overtimeHours,
        overtimeEarnings: round2(overtimeHours * OVERTIME_RATE),
        clockInAt: clockIn,
        workDate: new Date(`${workDay}T00:00:00.000Z`),
        shiftStartTime: start,
        isOvertimeShift,
    };
}

const rule = (
    toleranceMinutes: number,
    earlyArrivalCountsAsOvertime: boolean,
): OvertimeRule => ({ toleranceMinutes, earlyArrivalCountsAsOvertime });

describe('applyOvertimeRule', () => {
    describe('with the default rule', () => {
        it('keeps 06:50 to 15:00 as the stored 0.17 hours', () => {
            const input = storedInput({
                clockIn: wib('06:50'),
                clockOut: wib('15:00'),
            });

            const result = applyOvertimeRule(input, DEFAULT_OVERTIME_RULE);

            expect(input.overtimeHours).toBe(0.17);
            expect(result).toEqual({
                overtimeHours: 0.17,
                overtimeEarnings: 1700,
            });
        });

        it.each([
            ['no overtime', { clockIn: wib('07:00'), clockOut: wib('15:00') }],
            ['one minute over', { clockIn: wib('07:00'), clockOut: wib('15:01') }],
            ['early and late', { clockIn: wib('06:00'), clockOut: wib('17:30') }],
            [
                'second session',
                {
                    clockIn: wib('06:30'),
                    clockOut: wib('16:00'),
                    isOvertimeShift: true,
                },
            ],
            ['no clock-in', { clockIn: null, clockOut: wib('15:00') }],
            [
                'overnight shift',
                {
                    clockIn: wib('21:45'),
                    clockOut: wib('06:00', NEXT_DAY),
                    start: '22:00',
                    end: '06:00',
                },
            ],
        ] as [string, ShiftDay][])('returns %s unchanged', (_label, day) => {
            const input = storedInput(day);

            const result = applyOvertimeRule(input, DEFAULT_OVERTIME_RULE);

            expect(result).toEqual({
                overtimeHours: input.overtimeHours,
                overtimeEarnings: input.overtimeEarnings,
            });
        });

        it('returns odd stored values unchanged', () => {
            const input = {
                ...storedInput({ clockIn: wib('06:50'), clockOut: wib('15:00') }),
                overtimeHours: 0.004,
                overtimeEarnings: 12.34,
            };

            expect(applyOvertimeRule(input, DEFAULT_OVERTIME_RULE)).toEqual({
                overtimeHours: 0.004,
                overtimeEarnings: 12.34,
            });
        });
    });

    describe('tolerance', () => {
        it('drops 10 minutes of overtime at a tolerance of 10 (06:50 to 15:00)', () => {
            const input = storedInput({
                clockIn: wib('06:50'),
                clockOut: wib('15:00'),
            });

            expect(applyOvertimeRule(input, rule(10, true))).toEqual({
                overtimeHours: 0,
                overtimeEarnings: 0,
            });
        });

        it('drops exactly 10 minutes at a tolerance of 10 (07:00 to 15:10)', () => {
            const input = storedInput({
                clockIn: wib('07:00'),
                clockOut: wib('15:10'),
            });

            expect(applyOvertimeRule(input, rule(10, true)).overtimeHours).toBe(0);
        });

        it('counts 11 minutes in full at a tolerance of 10 (07:00 to 15:11)', () => {
            const input = storedInput({
                clockIn: wib('07:00'),
                clockOut: wib('15:11'),
            });

            const result = applyOvertimeRule(input, rule(10, true));

            expect(result).toEqual({
                overtimeHours: input.overtimeHours,
                overtimeEarnings: input.overtimeEarnings,
            });
            expect(result.overtimeHours).toBeGreaterThan(0);
        });

        it('does not touch a day without overtime', () => {
            const input = storedInput({
                clockIn: wib('07:00'),
                clockOut: wib('14:30'),
            });

            expect(applyOvertimeRule(input, rule(30, false))).toEqual({
                overtimeHours: 0,
                overtimeEarnings: 0,
            });
        });
    });

    describe('early arrival not counted', () => {
        it('zeroes 06:50 to 15:00 even with a tolerance of 0', () => {
            const input = storedInput({
                clockIn: wib('06:50'),
                clockOut: wib('15:00'),
            });

            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: 0,
                overtimeEarnings: 0,
            });
        });

        it('zeroes a clock-in with seconds (06:50:30 to 15:00)', () => {
            const input = storedInput({
                clockIn: wib('06:50:30'),
                clockOut: wib('15:00'),
            });

            expect(input.overtimeHours).toBe(0.16);
            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: 0,
                overtimeEarnings: 0,
            });
        });

        it('keeps only the minutes after the shift end (06:30 to 15:20)', () => {
            const input = storedInput({
                clockIn: wib('06:30'),
                clockOut: wib('15:20'),
            });

            const result = applyOvertimeRule(input, rule(0, false));

            expect(input.overtimeHours).toBe(0.83);
            expect(result.overtimeHours).toBe(0.33);
            expect(result.overtimeEarnings).toBe(
                round2((input.overtimeEarnings * 0.33) / 0.83),
            );
            expect(result.overtimeEarnings).toBeLessThan(input.overtimeEarnings);
        });

        it('applies the tolerance to what is left after the early minutes', () => {
            const input = storedInput({
                clockIn: wib('06:40'),
                clockOut: wib('15:20'),
            });

            const kept = applyOvertimeRule(input, rule(10, false));
            const dropped = applyOvertimeRule(input, rule(20, false));

            expect(kept.overtimeHours).toBe(0.34);
            expect(dropped).toEqual({ overtimeHours: 0, overtimeEarnings: 0 });
        });

        it('keeps stored values when arriving late and leaving late (07:30 to 15:45)', () => {
            const input = storedInput({
                clockIn: wib('07:30'),
                clockOut: wib('15:45'),
            });

            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: input.overtimeHours,
                overtimeEarnings: input.overtimeEarnings,
            });
            expect(input.overtimeHours).toBe(0.25);
        });

        it('makes no early deduction for a second session', () => {
            const input = storedInput({
                clockIn: wib('06:30'),
                clockOut: wib('16:00'),
                isOvertimeShift: true,
            });

            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: input.overtimeHours,
                overtimeEarnings: input.overtimeEarnings,
            });
        });

        it('makes no early deduction without a clock-in', () => {
            const input = storedInput({ clockIn: null, clockOut: wib('15:00') });

            expect(
                applyOvertimeRule(
                    { ...input, overtimeHours: 0.5, overtimeEarnings: 5000 },
                    rule(0, false),
                ),
            ).toEqual({ overtimeHours: 0.5, overtimeEarnings: 5000 });
        });

        it('zeroes an overnight shift started early (21:45 to 06:00, shift 22:00-06:00)', () => {
            const input = storedInput({
                clockIn: wib('21:45'),
                clockOut: wib('06:00', NEXT_DAY),
                start: '22:00',
                end: '06:00',
            });

            expect(input.overtimeHours).toBe(0.25);
            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: 0,
                overtimeEarnings: 0,
            });
        });

        it('makes no early deduction for an after-midnight arrival on an overnight shift', () => {
            const input = storedInput({
                clockIn: wib('00:30', NEXT_DAY),
                clockOut: wib('06:45', NEXT_DAY),
                start: '22:00',
                end: '06:00',
            });

            expect(applyOvertimeRule(input, rule(0, false))).toEqual({
                overtimeHours: input.overtimeHours,
                overtimeEarnings: input.overtimeEarnings,
            });
        });

        it('makes no early deduction when the shift start is malformed', () => {
            const input = {
                ...storedInput({ clockIn: wib('06:30'), clockOut: wib('15:20') }),
                shiftStartTime: 'soon',
            };

            expect(applyOvertimeRule(input, rule(0, false)).overtimeHours).toBe(
                0.83,
            );
        });
    });

    it('never returns more than the stored values', () => {
        const rules = [rule(0, false), rule(5, true), rule(15, false)];
        const days: ShiftDay[] = [
            { clockIn: wib('06:00'), clockOut: wib('17:37') },
            { clockIn: wib('06:41'), clockOut: wib('15:29') },
            { clockIn: wib('07:00'), clockOut: wib('15:03') },
            { clockIn: wib('05:15'), clockOut: wib('15:01') },
        ];

        for (const day of days) {
            const input = storedInput(day);
            for (const r of rules) {
                const result = applyOvertimeRule(input, r);
                expect(result.overtimeHours).toBeLessThanOrEqual(
                    input.overtimeHours,
                );
                expect(result.overtimeEarnings).toBeLessThanOrEqual(
                    input.overtimeEarnings,
                );
                expect(result.overtimeHours).toBeGreaterThanOrEqual(0);
            }
        }
    });

    it('does not mutate its input or the default rule', () => {
        const input = storedInput({
            clockIn: wib('06:30'),
            clockOut: wib('15:20'),
        });
        const snapshot = JSON.stringify(input);

        applyOvertimeRule(input, rule(0, false));

        expect(JSON.stringify(input)).toBe(snapshot);
        expect(Object.isFrozen(DEFAULT_OVERTIME_RULE)).toBe(true);
        expect(DEFAULT_OVERTIME_RULE).toEqual({
            toleranceMinutes: 0,
            earlyArrivalCountsAsOvertime: true,
        });
    });
});

describe('readOvertimeRule', () => {
    const dbReturning = (value: string | null) =>
        ({
            appSetting: {
                findUnique: vi.fn().mockResolvedValue(
                    value === null ? null : { value },
                ),
            },
        }) as unknown as PrismaClient;

    beforeEach(() => vi.clearAllMocks());

    it('reads the tolerance and early-arrival flag from the weekly rules', async () => {
        const db = dbReturning(
            JSON.stringify({
                overtime: {
                    source: 'MANUAL',
                    toleranceMinutes: 10,
                    earlyArrivalCountsAsOvertime: false,
                },
            }),
        );

        await expect(readOvertimeRule(db)).resolves.toEqual({
            toleranceMinutes: 10,
            earlyArrivalCountsAsOvertime: false,
        });
    });

    it('reads the default when stored rules have no tolerance keys', async () => {
        const db = dbReturning(JSON.stringify({ overtime: { source: 'AUTO' } }));

        await expect(readOvertimeRule(db)).resolves.toEqual(
            DEFAULT_OVERTIME_RULE,
        );
    });

    it.each([null, 'not json', JSON.stringify({ overtime: { source: 'X' } })])(
        'falls back to the default for stored value %j',
        async (stored) => {
            await expect(readOvertimeRule(dbReturning(stored))).resolves.toEqual(
                DEFAULT_OVERTIME_RULE,
            );
        },
    );

    it('falls back to the default instead of throwing when the read fails', async () => {
        const db = {
            appSetting: {
                findUnique: vi.fn().mockRejectedValue(new Error('db down')),
            },
        } as unknown as PrismaClient;

        await expect(readOvertimeRule(db)).resolves.toEqual(
            DEFAULT_OVERTIME_RULE,
        );
    });
});
