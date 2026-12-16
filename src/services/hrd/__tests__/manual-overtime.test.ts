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
