import { describe, expect, it } from 'vitest';
import {
    buildEmployeeAttendanceRates,
    compareAttendanceRates,
    isOverviewRangeDays,
    overviewDateRange,
    type EmployeeAttendanceRate,
    type RateEmployeeInput,
} from '../employee-attendance-rate';
import type { AttendanceTrendRecordInput } from '../attendance-trend';

// 2026-11-02 is a Monday; 2026-11-08 is a Sunday.
const FROM = '2026-11-02';
const TO = '2026-11-08';
const SHIFT = { startTime: '07:00' };

function rec(
    employeeId: string,
    date: string,
    status: AttendanceTrendRecordInput['status'],
    clockInWib: string | null = '06:55',
): AttendanceTrendRecordInput {
    return {
        employeeId,
        workDate: new Date(`${date}T00:00:00.000Z`),
        status,
        clockInAt: clockInWib ? new Date(`${date}T${clockInWib}:00+07:00`) : null,
        workShift: SHIFT,
    };
}

const ani: RateEmployeeInput = { id: 'a', name: 'Ani', code: 'K-01', joinDate: null };
const budi: RateEmployeeInput = { id: 'b', name: 'Budi', code: 'K-02', joinDate: null };

function build(records: AttendanceTrendRecordInput[], employees: RateEmployeeInput[] = [ani, budi]) {
    return buildEmployeeAttendanceRates({ from: FROM, to: TO, records, employees, graceMinutes: 5 });
}

describe('buildEmployeeAttendanceRates', () => {
    it('counts Mon–Sat working days and splits present, leave, absent and no record', () => {
        const result = build([
            rec('a', '2026-11-02', 'PRESENT'),
            rec('a', '2026-11-03', 'PRESENT', '07:30'),
            rec('a', '2026-11-04', 'ON_LEAVE', null),
            rec('a', '2026-11-05', 'ABSENT', null),
            rec('a', '2026-11-08', 'PRESENT'), // Sunday: ignored
        ]);
        const row = result.find((r) => r.employeeId === 'a');
        expect(row).toEqual({
            employeeId: 'a',
            name: 'Ani',
            code: 'K-01',
            workingDays: 6,
            present: 2,
            late: 1,
            onLeave: 1,
            absent: 1,
            noRecord: 2,
            rate: 33.3,
        });
    });

    it('judges an employee-day once using the best status of its records', () => {
        const [row] = build(
            [rec('a', '2026-11-02', 'ABSENT', null), rec('a', '2026-11-02', 'PRESENT')],
            [ani],
        );
        expect(row).toMatchObject({ present: 1, absent: 0, noRecord: 5 });
    });

    it('starts counting at the join date and leaves the rate empty without working days', () => {
        const joinedThursday = { ...budi, joinDate: new Date('2026-11-05T01:00:00.000Z') };
        const joinedLater = { id: 'c', name: 'Citra', code: 'K-03', joinDate: new Date('2026-12-01T00:00:00.000Z') };
        const result = build(
            [rec('b', '2026-11-05', 'PRESENT'), rec('b', '2026-11-06', 'PRESENT')],
            [joinedThursday, joinedLater],
        );
        expect(result.find((r) => r.employeeId === 'b')).toMatchObject({ workingDays: 3, present: 2, rate: 66.7 });
        expect(result.find((r) => r.employeeId === 'c')).toMatchObject({ workingDays: 0, rate: null });
    });

    it('sorts the lowest rate first and employees without working days last', () => {
        const newcomer = { id: 'c', name: 'Citra', code: 'K-03', joinDate: new Date('2026-12-01T00:00:00.000Z') };
        const days = ['2026-11-02', '2026-11-03', '2026-11-04'];
        const result = build(
            [...days.map((d) => rec('a', d, 'PRESENT')), rec('b', '2026-11-02', 'PRESENT')],
            [newcomer, ani, budi],
        );
        expect(result.map((r) => r.employeeId)).toEqual(['b', 'a', 'c']);
    });

    it('rejects an invalid range', () => {
        expect(() => buildEmployeeAttendanceRates({ from: TO, to: FROM, records: [], employees: [ani], graceMinutes: 5 })).toThrow();
    });
});

describe('compareAttendanceRates', () => {
    const row = (name: string, rate: number | null): EmployeeAttendanceRate => ({
        employeeId: name, name, code: name, workingDays: 1, present: 0, late: 0, onLeave: 0, absent: 0, noRecord: 0, rate,
    });

    it('breaks ties by name and keeps empty rates last', () => {
        const sorted = [row('Dewi', 50), row('Ani', 50), row('Eka', null), row('Fajar', null)].sort(compareAttendanceRates);
        expect(sorted.map((r) => r.name)).toEqual(['Ani', 'Dewi', 'Eka', 'Fajar']);
    });
});

describe('overviewDateRange', () => {
    it('ends yesterday and spans the requested number of days', () => {
        expect(overviewDateRange(7, '2026-12-04')).toEqual({ from: '2026-11-27', to: '2026-12-03' });
        expect(overviewDateRange(30, '2026-03-01')).toEqual({ from: '2026-01-30', to: '2026-02-28' });
    });

    it('accepts only the offered presets', () => {
        expect(isOverviewRangeDays(30)).toBe(true);
        expect(isOverviewRangeDays(31)).toBe(false);
        expect(isOverviewRangeDays('30')).toBe(false);
    });
});
