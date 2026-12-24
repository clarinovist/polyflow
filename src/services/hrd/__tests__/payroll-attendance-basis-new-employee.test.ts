import { describe, it, expect } from 'vitest';
import {
    computeAttendanceBasis,
    computeAttendanceProration,
    joinDateToWibDate,
    type AttendanceBasisInput,
} from '../payroll-attendance-basis';

// Juli 2026: 1 Juli = Rabu; Minggu = 5, 12, 19, 26 → 27 hari Senin–Sabtu.
const day = (d: number) => new Date(Date.UTC(2026, 6, d));

function basis(over: Partial<AttendanceBasisInput> = {}) {
    return computeAttendanceBasis({
        periodStart: day(1),
        periodEnd: day(31),
        today: new Date(Date.UTC(2026, 7, 15)),
        joinDate: null,
        records: [],
        leaves: [],
        ...over,
    });
}

const record = (
    d: number,
    status: 'PRESENT' | 'ABSENT' | 'ON_LEAVE',
    hasClockIn = false,
) => ({
    workDate: day(d),
    status,
    clockInAt: hasClockIn ? new Date(Date.UTC(2026, 6, d, 1)) : null,
});

describe('computeAttendanceBasis — beforeJoinDays', () => {
    it('counts Mon-Sat dates before a mid-month joinDate', () => {
        // 1-4, 6-11, 13-14
        expect(basis({ joinDate: day(15) }).beforeJoinDays).toBe(12);
    });

    it('is 0 when the employee joined on the first day of the period', () => {
        expect(basis({ joinDate: day(1) }).beforeJoinDays).toBe(0);
    });

    it('does not count Sundays when the joinDate is a Sunday', () => {
        // Minggu 12 Juli: 1-4 dan 6-11
        expect(basis({ joinDate: day(12) }).beforeJoinDays).toBe(10);
    });

    it('is 0 without a joinDate', () => {
        expect(basis({ joinDate: null }).beforeJoinDays).toBe(0);
    });

    it('is 0 for a joinDate years before the period', () => {
        expect(
            basis({ joinDate: new Date(Date.UTC(1990, 0, 1)) }).beforeJoinDays,
        ).toBe(0);
    });

    it('counts every working day when joinDate is after the period', () => {
        expect(
            basis({ joinDate: new Date(Date.UTC(2026, 7, 3)) }).beforeJoinDays,
        ).toBe(27);
    });

    it('counts dates before joinDate even when they are still in the future', () => {
        expect(basis({ today: day(2), joinDate: day(15) }).beforeJoinDays).toBe(
            12,
        );
    });

    it('uses the WIB calendar date of a joinDate close to midnight', () => {
        const justAfter = new Date('2026-07-14T17:00:00.000Z'); // 15 Jul 00:00 WIB
        const justBefore = new Date('2026-07-14T16:59:59.000Z'); // 14 Jul 23:59 WIB
        expect(
            basis({ joinDate: joinDateToWibDate(justAfter) }).beforeJoinDays,
        ).toBe(12);
        expect(
            basis({ joinDate: joinDateToWibDate(justBefore) }).beforeJoinDays,
        ).toBe(11);
    });

    it('never counts a day with clock-in before the joinDate', () => {
        const r = basis({
            joinDate: day(15),
            records: [record(13, 'PRESENT', true), record(14, 'PRESENT', true)],
        });
        expect(r.beforeJoinDays).toBe(10);
    });

    it('does not count ABSENT or leave days before the joinDate twice', () => {
        const r = basis({
            joinDate: day(15),
            records: [record(1, 'ABSENT'), record(2, 'ON_LEAVE')],
            leaves: [
                { type: 'PERMISSION', startDate: day(3), endDate: day(3) },
                { type: 'SICK', startDate: day(4), endDate: day(4) },
            ],
        });
        expect(r.absentDays).toBe(1);
        expect(r.unlinkedLeaveDays).toBe(1);
        expect(r.deductibleLeaveDays).toBe(1);
        expect(r.paidLeaveDays).toBe(1);
        expect(r.beforeJoinDays).toBe(8); // 12 - 4
    });
});

describe('computeAttendanceProration — beforeJoinDays', () => {
    const days = {
        workingDays: 27,
        absentDays: 1,
        deductibleLeaveDays: 1,
        beforeJoinDays: 12,
    };

    it('deducts beforeJoinDays when the rule is on, rounded once at the end', () => {
        // 5.000.000 / 27 x 14 = 2.592.592,59 (bukan jumlah hasil bulat per bagian)
        expect(computeAttendanceProration(5_000_000, days, true)).toBe(
            2_592_592.59,
        );
    });

    it('ignores beforeJoinDays when the rule is off', () => {
        expect(computeAttendanceProration(5_000_000, days, false)).toBe(
            370_370.37,
        );
    });

    it('never exceeds the base salary', () => {
        const all = {
            workingDays: 27,
            absentDays: 2,
            deductibleLeaveDays: 0,
            beforeJoinDays: 27,
        };
        expect(computeAttendanceProration(5_000_000, all, true)).toBe(
            5_000_000,
        );
    });
});
