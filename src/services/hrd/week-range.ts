/** Senin: konvensi lama untuk semua pemanggil yang tidak menyebut hari awal minggu. */
export const DEFAULT_WEEK_START_DAY = 1;
const DAYS_PER_WEEK = 7;

function normalizeWeekStartDay(weekStartDay: number): number {
    return Number.isInteger(weekStartDay) &&
        weekStartDay >= 0 &&
        weekStartDay < DAYS_PER_WEEK
        ? weekStartDay
        : DEFAULT_WEEK_START_DAY;
}

/**
 * Week bounds (UTC midnight). `weekStartDay` follows Date#getUTCDay
 * (0 = Minggu … 6 = Sabtu); the default keeps the historic Monday–Sunday week.
 * For queries: extend ±1 day to catch WIB edge cases (e.g. Mon 02:00 WIB = Sun 19:00 UTC).
 */
export function startOfWeek(
    date: Date,
    weekStartDay: number = DEFAULT_WEEK_START_DAY,
): Date {
    const d = new Date(date);
    const offset =
        (d.getUTCDay() - normalizeWeekStartDay(weekStartDay) + DAYS_PER_WEEK) %
        DAYS_PER_WEEK;
    return new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - offset),
    );
}

export function endOfWeek(
    date: Date,
    weekStartDay: number = DEFAULT_WEEK_START_DAY,
): Date {
    const start = startOfWeek(date, weekStartDay);
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + DAYS_PER_WEEK - 1);
    end.setUTCHours(23, 59, 59, 999);
    return end;
}

/**
 * Tanggal acuan minggu dari parameter layar/URL. Nilai kosong atau tidak valid
 * jatuh ke hari ini (`todayWibDate`, YYYY-MM-DD) supaya tidak melempar error.
 */
export function resolveDateInWeek(
    value: Date | string | null | undefined,
    todayWibDate: string,
): Date {
    const parsed = value ? new Date(value) : null;
    return parsed && !Number.isNaN(parsed.getTime())
        ? parsed
        : new Date(`${todayWibDate}T00:00:00.000Z`);
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Parameter URL `?date=YYYY-MM-DD` yang valid; selain itu undefined (minggu berjalan). */
export function parseIsoDateParam(value: unknown): string | undefined {
    if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
        return undefined;
    }
    return Number.isNaN(new Date(value).getTime()) ? undefined : value;
}

/** WIB-safe query range: extend ±1 day to cover midnight WIB edge cases. */
export function weekQueryRange(weekStart: Date, weekEnd: Date) {
    const from = new Date(weekStart);
    from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(weekEnd);
    to.setUTCDate(to.getUTCDate() + 1);
    to.setUTCHours(23, 59, 59, 999);
    return { from, to };
}

/**
 * True if this Mon–Sun week contains the last calendar day of any month.
 * Used for once-per-month BPJS deduction on weekly payroll (last week of month).
 * Dates compared as UTC calendar days (same convention as startOfWeek/endOfWeek).
 */
export function isLastWeekOfMonth(weekStart: Date, weekEnd: Date): boolean {
    return monthEndContainedInWeek(weekStart, weekEnd) != null;
}

/**
 * If the week contains a month-end day, returns { year, month (1–12) } for that month.
 * A 7-day week can contain at most one month-end.
 */
export function monthEndContainedInWeek(
    weekStart: Date,
    weekEnd: Date,
): { year: number; month: number } | null {
    const startMs = Date.UTC(
        weekStart.getUTCFullYear(),
        weekStart.getUTCMonth(),
        weekStart.getUTCDate(),
    );
    const endMs = Date.UTC(
        weekEnd.getUTCFullYear(),
        weekEnd.getUTCMonth(),
        weekEnd.getUTCDate(),
    );

    // Candidate months: month of weekStart and month of weekEnd (usually same or adjacent)
    const candidates = new Set<string>();
    candidates.add(`${weekStart.getUTCFullYear()}-${weekStart.getUTCMonth()}`);
    candidates.add(`${weekEnd.getUTCFullYear()}-${weekEnd.getUTCMonth()}`);

    for (const key of candidates) {
        const [yStr, mStr] = key.split('-');
        const y = Number(yStr);
        const m = Number(mStr); // 0-indexed
        // Last day of month m: day 0 of next month
        const lastDayMs = Date.UTC(y, m + 1, 0);
        if (lastDayMs >= startMs && lastDayMs <= endMs) {
            return { year: y, month: m + 1 };
        }
    }
    return null;
}
