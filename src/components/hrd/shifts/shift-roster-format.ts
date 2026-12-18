import type { ShiftRosterImpact } from '@/services/hrd/shift-roster-service';

const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
] as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
    year: number;
    month: number;
    day: number;
}

function parseYmd(value: string): Ymd | null {
    const match = DATE_PATTERN.exec(value);
    if (!match) return null;
    const ymd = { year: +match[1], month: +match[2], day: +match[3] };
    return ymd.month >= 1 && ymd.month <= 12 ? ymd : null;
}

const monthName = (ymd: Ymd) => MONTHS[ymd.month - 1];

/** "21 Des" atau, dengan tahun, "21 Des 2026". Tanggal tak dikenal dikembalikan apa adanya. */
export function formatDay(value: string, withYear = false): string {
    const ymd = parseYmd(value);
    if (!ymd) return value;
    const base = `${ymd.day} ${monthName(ymd)}`;
    return withYear ? `${base} ${ymd.year}` : base;
}

/** "21–27 Des", "28 Des–3 Jan", atau dengan tahun bila beda tahun. */
export function formatPeriodRange(from: string, to: string): string {
    const start = parseYmd(from);
    const end = parseYmd(to);
    if (!start || !end) return `${from}–${to}`;
    if (from === to) return formatDay(from);
    if (start.year !== end.year) {
        return `${formatDay(from, true)}–${formatDay(to, true)}`;
    }
    if (start.month === end.month) {
        return `${start.day}–${end.day} ${monthName(end)}`;
    }
    return `${formatDay(from)}–${formatDay(to)}`;
}

/** Jumlah hari termasuk kedua ujung; null bila tanggal tak valid atau terbalik. */
export function countPeriodDays(from: string, to: string): number | null {
    const start = parseYmd(from);
    const end = parseYmd(to);
    if (!start || !end) return null;
    const diff =
        Date.UTC(end.year, end.month - 1, end.day) -
        Date.UTC(start.year, start.month - 1, start.day);
    return diff < 0 ? null : Math.round(diff / MS_PER_DAY) + 1;
}

/** "18–24 Des 2026 (7 hari)"; null bila periode belum valid. */
export function formatPeriodSummary(from: string, to: string): string | null {
    const days = countPeriodDays(from, to);
    const start = parseYmd(from);
    const end = parseYmd(to);
    if (days === null || !start || !end) return null;
    const sameMonth = start.year === end.year && start.month === end.month;
    const range = sameMonth
        ? `${formatPeriodRange(from, to)} ${end.year}`
        : `${formatDay(from, true)}–${formatDay(to, true)}`;
    return from === to
        ? `${formatDay(from, true)} (1 hari)`
        : `${range} (${days} hari)`;
}

/** Asal shift yang berlaku sekarang: "shift tetap" atau "jadwal 1–7 Jan". */
export function describeShiftSource(
    period: { from: string; to: string } | null,
): string {
    return period
        ? `jadwal ${formatPeriodRange(period.from, period.to)}`
        : 'shift tetap';
}

function describeOldRange(impact: ShiftRosterImpact): string {
    return impact.to
        ? formatPeriodRange(impact.from, impact.to)
        : `${formatDay(impact.from)} dan seterusnya`;
}

/** Satu kalimat per baris pratinjau: nama karyawan ditulis terpisah oleh pemanggil. */
export function describeImpact(impact: ShiftRosterImpact): string {
    switch (impact.kind) {
        case 'REMOVED':
            return `Jadwal ${impact.shiftName} ${describeOldRange(impact)} dihapus`;
        case 'REMOVED_INACTIVE_SHIFT':
            return `Jadwal periode ini memakai shift nonaktif (${impact.shiftName}), dihapus`;
        case 'REMOVED_INACTIVE_EMPLOYEE':
            return 'Jadwal periode ini milik karyawan nonaktif, dihapus';
        case 'RESTARTED': {
            const newStart = formatDay(impact.newFrom ?? impact.from);
            const subject = impact.to
                ? `Jadwal ${impact.shiftName} ${describeOldRange(impact)}`
                : `Shift tetap ${impact.shiftName} (mulai ${formatDay(impact.from)})`;
            return `${subject} dimulai ulang ${newStart}`;
        }
    }
}
