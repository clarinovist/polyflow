const RATE_FORMAT = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

export function formatRate(rate: number | null | undefined): string {
    return rate === null || rate === undefined ? '—' : `${RATE_FORMAT.format(rate)}%`;
}

const SHORT_DATE = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
});

/** "2026-11-09" → "9 Nov" (date-only strings are UTC midnight). */
export function formatShortDate(isoDate: string): string {
    return SHORT_DATE.format(new Date(`${isoDate}T00:00:00.000Z`));
}

const GOOD_RATE = 90;
const FAIR_RATE = 75;

/** Tailwind tone for an attendance percentage. */
export function rateToneClass(rate: number | null): string {
    if (rate === null) return 'bg-muted';
    if (rate >= GOOD_RATE) return 'bg-emerald-500';
    if (rate >= FAIR_RATE) return 'bg-amber-500';
    return 'bg-rose-500';
}
