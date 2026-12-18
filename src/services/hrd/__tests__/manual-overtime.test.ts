import { describe, expect, it } from 'vitest';
import {
    allocateManualOvertime,
    sumHoursByDate,
    type OvertimeAllocationRecord,
} from '../manual-overtime';

function record(
    overrides: Partial<OvertimeAllocationRecord> = {},
): OvertimeAllocationRecord {
    return {
        dateKey: '2026-07-15',
        isOvertimeShift: false,
        clockInAt: new Date('2026-07-15T00:00:00.000Z'),
        overtimeHours: 2,
        overtimeEarnings: 33000,
        isPresent: true,
        overtimeRate: 16500,
        ...overrides,
    };
}

const approved = (entries: Record<string, number>) =>
    new Map(Object.entries(entries));

describe('allocateManualOvertime', () => {
    it('pays nothing for a date without approved hours', () => {
        expect(allocateManualOvertime([record()], approved({}))).toEqual([
            { hours: 0, earnings: 0 },
        ]);
    });

    it('pays the approved hours at the stored overtime rate', () => {
        expect(
            allocateManualOvertime([record()], approved({ '2026-07-15': 1.5 })),
        ).toEqual([{ hours: 1.5, earnings: 24750 }]);
    });

    it('never pays more than the overtime recorded by attendance', () => {
        expect(
            allocateManualOvertime([record()], approved({ '2026-07-15': 4 })),
        ).toEqual([{ hours: 2, earnings: 33000 }]);
    });

    it('pays nothing when attendance shows no overtime', () => {
        const noOvertime = record({ overtimeHours: 0, overtimeEarnings: 0 });
        expect(
            allocateManualOvertime([noOvertime], approved({ '2026-07-15': 3 })),
        ).toEqual([{ hours: 0, earnings: 0 }]);
    });

    it('uses the first shift before the second session of the same date', () => {
        const secondSession = record({
            isOvertimeShift: true,
            clockInAt: new Date('2026-07-15T08:00:00.000Z'),
            overtimeHours: 1,
            overtimeEarnings: 16500,
        });
        const firstShift = record({ overtimeHours: 1, overtimeEarnings: 16500 });

        const pay = allocateManualOvertime(
            [secondSession, firstShift],
            approved({ '2026-07-15': 1.5 }),
        );

        expect(pay).toEqual([
            { hours: 0.5, earnings: 8250 },
            { hours: 1, earnings: 16500 },
        ]);
    });

    it('keeps each date to its own approved hours', () => {
        const pay = allocateManualOvertime(
            [
                record({ dateKey: '2026-07-14' }),
                record({ dateKey: '2026-07-15' }),
            ],
            approved({ '2026-07-15': 1 }),
        );
        expect(pay).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 1, earnings: 16500 },
        ]);
    });
});

describe('allocateManualOvertime — APPROVED_HOURS', () => {
    const noAttendanceOvertime = record({
        overtimeHours: 0,
        overtimeEarnings: 0,
    });
    const allocate = (
        records: OvertimeAllocationRecord[],
        hours: Record<string, number>,
    ) => allocateManualOvertime(records, approved(hours), 'APPROVED_HOURS');

    it('pays the approved hours at the overtime rate even when attendance shows no overtime', () => {
        expect(
            allocate([noAttendanceOvertime], { '2026-07-15': 1 }),
        ).toEqual([{ hours: 1, earnings: 16500 }]);
    });

    it('pays the full approved hours when they exceed the attendance overtime', () => {
        const oneHourLong = record({ overtimeHours: 1, overtimeEarnings: 16500 });
        expect(allocate([oneHourLong], { '2026-07-15': 3 })).toEqual([
            { hours: 3, earnings: 49500 },
        ]);
    });

    it('rounds hours and earnings to two decimals', () => {
        expect(
            allocate([noAttendanceOvertime], { '2026-07-15': 1.333 }),
        ).toEqual([{ hours: 1.33, earnings: 21945 }]);
    });

    it('pays nothing when no record of the date is present', () => {
        const absent = record({ isPresent: false });
        expect(allocate([absent], { '2026-07-15': 1 })).toEqual([
            { hours: 0, earnings: 0 },
        ]);
    });

    it('pays nothing when the overtime rate is zero', () => {
        expect(
            allocate([record({ overtimeRate: 0 })], { '2026-07-15': 1 }),
        ).toEqual([{ hours: 0, earnings: 0 }]);
    });

    it('pays nothing for a date without approved hours or with zero hours', () => {
        expect(allocate([record()], {})).toEqual([{ hours: 0, earnings: 0 }]);
        expect(allocate([record()], { '2026-07-15': 0 })).toEqual([
            { hours: 0, earnings: 0 },
        ]);
    });

    it('gives all approved hours to the first shift only, never twice', () => {
        const firstShift = record();
        const secondSession = record({
            isOvertimeShift: true,
            clockInAt: new Date('2026-07-15T08:00:00.000Z'),
        });

        expect(allocate([secondSession, firstShift], { '2026-07-15': 1 })).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 1, earnings: 16500 },
        ]);
    });

    it('falls to the second session when the first shift is not present', () => {
        const absentFirst = record({ isPresent: false });
        const secondSession = record({
            isOvertimeShift: true,
            clockInAt: new Date('2026-07-15T08:00:00.000Z'),
            overtimeRate: 20000,
        });

        expect(allocate([absentFirst, secondSession], { '2026-07-15': 2 })).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 2, earnings: 40000 },
        ]);
    });

    it('skips a present first shift that has no overtime rate', () => {
        const noRate = record({ overtimeRate: 0 });
        const secondSession = record({
            isOvertimeShift: true,
            clockInAt: new Date('2026-07-15T08:00:00.000Z'),
        });

        expect(allocate([noRate, secondSession], { '2026-07-15': 1 })).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 1, earnings: 16500 },
        ]);
    });

    it('keeps each date to its own approved hours', () => {
        const pay = allocate(
            [
                record({ dateKey: '2026-07-14' }),
                record({ dateKey: '2026-07-15' }),
            ],
            { '2026-07-15': 1 },
        );
        expect(pay).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 1, earnings: 16500 },
        ]);
    });

    it('does not modify the records it receives', () => {
        const records = [record(), record({ isOvertimeShift: true })];
        const snapshot = JSON.stringify(records);

        allocate(records, { '2026-07-15': 1 });

        expect(JSON.stringify(records)).toBe(snapshot);
    });
});

describe('allocateManualOvertime — default basis', () => {
    it('behaves as ATTENDANCE_CAPPED when the basis is left out', () => {
        const records = [
            record({ overtimeHours: 0, overtimeEarnings: 0 }),
            record({
                dateKey: '2026-07-16',
                overtimeHours: 1,
                overtimeEarnings: 16500,
            }),
        ];
        const hours = approved({ '2026-07-15': 2, '2026-07-16': 3 });

        expect(allocateManualOvertime(records, hours)).toEqual(
            allocateManualOvertime(records, hours, 'ATTENDANCE_CAPPED'),
        );
        expect(allocateManualOvertime(records, hours)).toEqual([
            { hours: 0, earnings: 0 },
            { hours: 1, earnings: 16500 },
        ]);
    });
});

describe('sumHoursByDate', () => {
    it('adds hours that fall on the same work date', () => {
        const totals = sumHoursByDate([
            { workDate: new Date('2026-07-15T00:00:00.000Z'), hours: 1 },
            { workDate: new Date('2026-07-15T00:00:00.000Z'), hours: 0.5 },
            { workDate: new Date('2026-07-16T00:00:00.000Z'), hours: 2 },
        ]);
        expect(Object.fromEntries(totals)).toEqual({
            '2026-07-15': 1.5,
            '2026-07-16': 2,
        });
    });
});
