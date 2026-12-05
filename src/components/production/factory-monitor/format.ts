import type { ProcessKey } from '@/lib/production/process-keys';
import { formatRupiah } from '@/lib/utils/utils';

const COUNT_FORMAT = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
});
const DECIMAL_FORMAT = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 1,
});
const MONTH_FORMAT = new Intl.DateTimeFormat('id-ID', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
});
const EMPTY_VALUE = '—';
const MINUTES_PER_HOUR = 60;
const PERCENT_SCALE = 100;

const PROCESS_LABELS: Record<ProcessKey, string> = {
    MIXING: 'Mixing',
    EXTRUSION: 'Extrusion',
    PACKING: 'Packing',
    OTHER: 'Proses lain',
};

export function processLabel(process: ProcessKey): string {
    return PROCESS_LABELS[process];
}

/** Series title "<Proses> · <satuan>"; units are never merged into one series. */
export function seriesTitle(process: ProcessKey, unit: string): string {
    return `${processLabel(process)} · ${unit}`;
}

export function formatCount(value: number): string {
    return COUNT_FORMAT.format(value);
}

export function formatDecimal(value: number | null): string {
    return value === null ? EMPTY_VALUE : DECIMAL_FORMAT.format(value);
}

export function formatDurationMinutes(minutes: number): string {
    const total = Math.round(minutes);
    if (total < MINUTES_PER_HOUR) return `${formatCount(total)} menit`;
    const hours = Math.floor(total / MINUTES_PER_HOUR);
    const rest = total % MINUTES_PER_HOUR;
    const hourLabel = `${formatCount(hours)} jam`;
    return rest === 0 ? hourLabel : `${hourLabel} ${formatCount(rest)} menit`;
}

export function formatDays(days: number | null): string {
    return days === null ? EMPTY_VALUE : `${formatCount(days)} hari`;
}

/** "2025-12" becomes "Des 25"; UTC so the month never shifts with the local zone. */
export function formatMonthLabel(month: string): string {
    return MONTH_FORMAT.format(new Date(`${month}-01T00:00:00.000Z`));
}

export function formatCostPerUnit(value: number | null): string {
    return value === null ? EMPTY_VALUE : formatRupiah(value);
}

/** Bar width in percent of the largest value; 0 when nothing is above zero. */
export function barPercent(value: number, max: number): number {
    return max > 0 ? (value / max) * PERCENT_SCALE : 0;
}
