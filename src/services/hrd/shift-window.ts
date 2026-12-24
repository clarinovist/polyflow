import { ValidationError } from '@/lib/errors/errors';

const MINUTES_PER_DAY = 1440;
const DEFAULT_SHIFT_HOURS = 8;
const WIB_OFFSET_HOURS = 7;
const WIB_OFFSET_MS = WIB_OFFSET_HOURS * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const OVERTIME_MULTIPLIER = 1.5;
/** Datang paling awal sekian menit sebelum shift dini hari = shift besok. */
const EARLY_ARRIVAL_WINDOW_MINUTES = 120;

/**
 * Shift window utilities for attendance.
 * Handles overnight shifts, planned hours calculation, and workDate resolution.
 */

/** Parse "HH:MM" string to minutes since midnight. */
function parseTime(time: string): number {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
}

/** Check if a shift crosses midnight (e.g. 22:00 → 06:00). */
export function isOvernightShift(startTime: string, endTime: string): boolean {
    return parseTime(startTime) > parseTime(endTime);
}

/**
 * Jam masuk `HH:MM` sebelum tengah malam untuk shift dini hari yang tidak
 * lintas malam (hanya mungkin bila mulai < 02:00): tanggal kalendernya sehari
 * sebelum tanggal kerja.
 */
export function isPreviousDayArrival(
    clockInTime: string,
    shiftStartTime: string,
    shiftEndTime: string,
): boolean {
    if (isOvernightShift(shiftStartTime, shiftEndTime)) return false;
    const earliest =
        MINUTES_PER_DAY +
        parseTime(shiftStartTime) -
        EARLY_ARRIVAL_WINDOW_MINUTES;
    return parseTime(clockInTime) >= earliest;
}

/** Tarif lembur per jam bawaan: upah per jam standar × pengali lembur. */
export function defaultOvertimeHourlyRate(
    dailyRate: number,
    standardDayHours: number,
): number {
    if (standardDayHours <= 0) return 0;
    return (
        Math.round((dailyRate / standardDayHours) * OVERTIME_MULTIPLIER * 100) /
        100
    );
}

/**
 * Canonical shift start (WIB) for a work date `YYYY-MM-DD` and a start time
 * `HH:MM`. Null when either part is malformed.
 */
export function shiftStartAt(
    workDate: string,
    shiftStartTime: string,
): Date | null {
    const match = /^(\d{2}):(\d{2})$/.exec(shiftStartTime);
    if (!match) return null;
    const shiftStart = new Date(
        workDate + 'T' + match[1] + ':' + match[2] + ':00+07:00',
    );
    return Number.isNaN(shiftStart.getTime()) ? null : shiftStart;
}

/** Compare a recorded clock-in with its canonical shift start in WIB. */
export function isLateForShift(
    clockInAt: Date,
    workDate: string,
    shiftStartTime: string,
    graceMinutes: number,
): boolean {
    const shiftStart = shiftStartAt(workDate, shiftStartTime);
    if (!shiftStart) return false;
    return clockInAt.getTime() > shiftStart.getTime() + graceMinutes * 60_000;
}

/**
 * Calculate planned hours from startTime/endTime strings.
 * Handles overnight shifts correctly.
 * Returns null if times are invalid.
 */
export function calcPlannedHours(
    startTime: string,
    endTime: string,
): number | null {
    const start = parseTime(startTime);
    const end = parseTime(endTime);
    if (isNaN(start) || isNaN(end)) return null;

    const minutes = end > start ? end - start : MINUTES_PER_DAY - start + end; // overnight

    return Math.round((minutes / 60) * 100) / 100; // 2 decimal places
}

/**
 * Resolve workDate from a clock-in timestamp.
 * Uses Asia/Jakarta (WIB, UTC+7).
 * Overnight shift (e.g. 20:00→08:00): a clock-in before the shift END is an
 * after-midnight arrival for a shift that began yesterday → workDate = previous
 * day. Earlier arrivals (midday, or just before the start) belong to today's
 * shift. A shift ending exactly at 00:00 (e.g. 16:00→00:00) can never match
 * (no time is before 00:00), so its workDate is always the clock-in calendar day.
 * Shift mulai 00:00-01:59 (tidak lintas malam): datang ≤ 120 menit sebelum
 * mulai = workDate besok (lihat isPreviousDayArrival).
 * Normal: workDate = calendar date of clock-in in WIB.
 */
export function resolveWorkDate(
    clockInAt: Date,
    shiftStartTime: string,
    shiftEndTime: string,
): Date {
    const wib = new Date(clockInAt.getTime() + WIB_OFFSET_MS);
    const wibMinutes = wib.getUTCHours() * 60 + wib.getUTCMinutes();
    const endMinutes = parseTime(shiftEndTime);

    if (
        isOvernightShift(shiftStartTime, shiftEndTime) &&
        wibMinutes < endMinutes
    ) {
        const prevDay = new Date(wib.getTime() - MS_PER_DAY);
        return new Date(prevDay.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    }

    const clockInTime = wib.toISOString().slice(11, 16);
    if (isPreviousDayArrival(clockInTime, shiftStartTime, shiftEndTime)) {
        const nextDay = new Date(wib.getTime() + MS_PER_DAY);
        return new Date(nextDay.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    }

    return new Date(wib.toISOString().slice(0, 10) + 'T00:00:00.000Z');
}

/** Get today's date string in WIB (Asia/Jakarta, UTC+7). */
export function todayWibDateString(): string {
    return wibDateStringFrom(new Date());
}

/** Date string YYYY-MM-DD in WIB for an arbitrary timestamp. */
export function wibDateStringFrom(date: Date): string {
    const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
    return wib.toISOString().slice(0, 10);
}

/** Date-only Date (UTC midnight) from a timestamp in WIB calendar. */
export function wibDateFrom(date: Date): Date {
    return new Date(wibDateStringFrom(date) + 'T00:00:00.000Z');
}

/**
 * Calculate actual hours between clock-in and clock-out.
 * Returns hours rounded to 2 decimal places.
 */
export function calcActualHours(clockInAt: Date, clockOutAt: Date): number {
    const ms = clockOutAt.getTime() - clockInAt.getTime();
    const hours = ms / (1000 * 60 * 60);
    return Math.round(hours * 100) / 100;
}

/**
 * Calculate overtime hours: max(0, actual - planned).
 * Returns 0 if actual <= planned or if no clock-out yet.
 */
export function calcOvertimeHours(
    actualHours: number,
    plannedHours: number,
): number {
    const diff = actualHours - plannedHours;
    return diff > 0 ? Math.round(diff * 100) / 100 : 0;
}

/**
 * Calculate regular hours: min(actual, planned).
 */
export function calcRegularHours(
    actualHours: number,
    plannedHours: number,
): number {
    return Math.round(Math.min(actualHours, plannedHours) * 100) / 100;
}

/**
 * Get effective planned hours: explicit override or calculated from start/end.
 */
export function getEffectivePlannedHours(
    plannedHours: number | null | undefined,
    startTime: string,
    endTime: string,
): number {
    if (plannedHours != null && plannedHours > 0) return plannedHours;
    return calcPlannedHours(startTime, endTime) ?? DEFAULT_SHIFT_HOURS;
}

const NAIVE_DATETIME_RE =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/**
 * Parse a datetime-local string as WIB (Asia/Jakarta, UTC+7).
 *
 * `<input type="datetime-local">` emits naive strings like `2026-07-28T16:00`.
 * `new Date()` would read those in the *runtime* timezone — UTC inside the
 * container — silently shifting every HRD correction by 7 hours. Attendance is
 * always entered in WIB, so pin the offset instead of trusting the runtime.
 * Strings with an explicit offset (`Z` or `±HH:MM`) are honoured as-is.
 */
export function parseWibDateTime(value: string): Date {
    if (typeof value !== 'string' || !value.trim()) {
        throw new ValidationError('Input datetime tidak valid');
    }

    if (value.includes('Z') || /[+-]\d{2}:\d{2}$/.test(value)) {
        const d = new Date(value);
        if (isNaN(d.getTime())) {
            throw new ValidationError(
                `Format datetime tidak valid: "${value}"`,
            );
        }
        return d;
    }

    const m = NAIVE_DATETIME_RE.exec(value);
    if (!m) {
        throw new ValidationError(`Format datetime tidak valid: "${value}"`);
    }

    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = m[6] !== undefined ? Number(m[6]) : 0;
    const ms = m[7] !== undefined ? Number(m[7].padEnd(3, '0')) : 0;

    if (
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        throw new ValidationError(`Format datetime tidak valid: "${value}"`);
    }

    // Construct UTC instant: naive value is WIB (UTC+7), subtract 7 hours.
    const utcMs =
        Date.UTC(year, month - 1, day, hour, minute, second, ms) -
        WIB_OFFSET_MS;
    return new Date(utcMs);
}
