import { getWibDayBounds } from '@/lib/utils/timezone';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RangeBounds {
    from: string;
    to: string;
    /** WIB midnight of the first day. */
    start: Date;
    /** WIB 23:59:59.999 of the last day. */
    end: Date;
}

function utcMidnight(date: string): number {
    return Date.parse(`${date}T00:00:00.000Z`);
}

function isoDay(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/** Inclusive list of YYYY-MM-DD dates from..to; empty when to is before from. */
export function listDates(from: string, to: string): string[] {
    const start = utcMidnight(from);
    const count = Math.round((utcMidnight(to) - start) / MS_PER_DAY) + 1;
    return Array.from({ length: Math.max(0, count) }, (_, index) =>
        isoDay(start + index * MS_PER_DAY),
    );
}

/** Monday (YYYY-MM-DD) of the week that contains date. */
export function wibWeekStart(date: string): string {
    const ms = utcMidnight(date);
    const daysSinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
    return isoDay(ms - daysSinceMonday * MS_PER_DAY);
}

export function resolveRangeBounds(from: string, to: string): RangeBounds {
    return {
        from,
        to,
        start: getWibDayBounds(from).startOfDay,
        end: getWibDayBounds(to).endOfDay,
    };
}
