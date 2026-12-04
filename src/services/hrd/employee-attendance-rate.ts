import {
    bestStatusPerEmployee,
    isLateRecord,
    type AttendanceTodayRecord,
} from './hrd-dashboard-attendance';
import type { AttendanceTrendRecordInput } from './attendance-trend';
import { validateTrendRange } from './attendance-trend';
import { wibDateStringFrom } from './shift-window';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SUNDAY = 0;
const RATE_PRECISION = 10;

export const OVERVIEW_RANGE_PRESETS = [7, 30, 90] as const;
export type OverviewRangeDays = (typeof OVERVIEW_RANGE_PRESETS)[number];
export const DEFAULT_OVERVIEW_RANGE_DAYS: OverviewRangeDays = 30;

export function isOverviewRangeDays(value: unknown): value is OverviewRangeDays {
    return OVERVIEW_RANGE_PRESETS.includes(value as OverviewRangeDays);
}

/**
 * Inclusive range of `days` calendar days ending yesterday (WIB). Today is left
 * out because shifts that have not started yet would read as "no record".
 */
export function overviewDateRange(
    days: number,
    todayWib: string,
): { from: string; to: string } {
    const end = new Date(new Date(`${todayWib}T00:00:00.000Z`).getTime() - MS_PER_DAY);
    const start = new Date(end.getTime() - (days - 1) * MS_PER_DAY);
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export interface RateEmployeeInput {
    id: string;
    name: string;
    code: string;
    joinDate: Date | null;
}

export interface EmployeeAttendanceRate {
    employeeId: string;
    name: string;
    code: string;
    /** Mon–Sat days in range on or after the join date. */
    workingDays: number;
    present: number;
    late: number;
    onLeave: number;
    absent: number;
    noRecord: number;
    /** present / workingDays in percent; null when there is no working day. */
    rate: number | null;
}

export interface BuildEmployeeAttendanceRatesInput {
    from: string;
    to: string;
    records: readonly AttendanceTrendRecordInput[];
    employees: readonly RateEmployeeInput[];
    graceMinutes: number;
}

type Counters = Omit<EmployeeAttendanceRate, 'employeeId' | 'name' | 'code' | 'rate'>;

function emptyCounters(): Counters {
    return { workingDays: 0, present: 0, late: 0, onLeave: 0, absent: 0, noRecord: 0 };
}

function toTodayRecord(record: AttendanceTrendRecordInput): AttendanceTodayRecord {
    return {
        employeeId: record.employeeId,
        status: record.status,
        clockInAt: record.clockInAt,
        clockInDistance: null,
        clockInPhotoUrl: null,
        overtimeHours: 0,
        workShift: record.workShift,
    };
}

/** Records grouped by "date|employeeId" so each employee-day is judged once. */
function groupByEmployeeDay(
    records: readonly AttendanceTrendRecordInput[],
): Map<string, AttendanceTodayRecord[]> {
    const grouped = new Map<string, AttendanceTodayRecord[]>();
    for (const record of records) {
        const key = `${record.workDate.toISOString().slice(0, 10)}|${record.employeeId}`;
        grouped.set(key, [...(grouped.get(key) ?? []), toTodayRecord(record)]);
    }
    return grouped;
}

function workingDates(from: string, to: string): string[] {
    const { fromDate, toDate } = validateTrendRange(from, to);
    const dates: string[] = [];
    for (let t = fromDate.getTime(); t <= toDate.getTime(); t += MS_PER_DAY) {
        const day = new Date(t);
        if (day.getUTCDay() !== SUNDAY) dates.push(day.toISOString().slice(0, 10));
    }
    return dates;
}

function countEmployee(
    employee: RateEmployeeInput,
    dates: readonly string[],
    byEmployeeDay: Map<string, AttendanceTodayRecord[]>,
    graceMinutes: number,
): Counters {
    const joinDate = employee.joinDate ? wibDateStringFrom(employee.joinDate) : null;
    const counters = emptyCounters();
    for (const date of dates) {
        if (joinDate !== null && joinDate > date) continue;
        counters.workingDays += 1;
        const dayRecords = byEmployeeDay.get(`${date}|${employee.id}`) ?? [];
        const status = bestStatusPerEmployee(dayRecords).get(employee.id);
        if (status === 'PRESENT') {
            counters.present += 1;
            const isLate = dayRecords.some(
                (r) => r.status === 'PRESENT' && isLateRecord(r, date, graceMinutes),
            );
            if (isLate) counters.late += 1;
        } else if (status === 'ON_LEAVE') counters.onLeave += 1;
        else if (status === 'ABSENT') counters.absent += 1;
        else counters.noRecord += 1;
    }
    return counters;
}

function roundRate(value: number): number {
    return Math.round(value * RATE_PRECISION) / RATE_PRECISION;
}

/** Lowest rate first; employees without working days last; then by name. */
export function compareAttendanceRates(
    a: EmployeeAttendanceRate,
    b: EmployeeAttendanceRate,
): number {
    if (a.rate === null && b.rate !== null) return 1;
    if (b.rate === null && a.rate !== null) return -1;
    if (a.rate !== null && b.rate !== null && a.rate !== b.rate) return a.rate - b.rate;
    return a.name.localeCompare(b.name, 'id');
}

/**
 * Pure: per-employee attendance percentage over Mon–Sat working days, using
 * the same day and join-date rules as the team attendance trend.
 */
export function buildEmployeeAttendanceRates(
    input: BuildEmployeeAttendanceRatesInput,
): EmployeeAttendanceRate[] {
    const dates = workingDates(input.from, input.to);
    const byEmployeeDay = groupByEmployeeDay(input.records);
    return input.employees
        .map((employee) => {
            const counters = countEmployee(employee, dates, byEmployeeDay, input.graceMinutes);
            return {
                employeeId: employee.id,
                name: employee.name,
                code: employee.code,
                ...counters,
                rate:
                    counters.workingDays > 0
                        ? roundRate((counters.present / counters.workingDays) * 100)
                        : null,
            };
        })
        .sort(compareAttendanceRates);
}
