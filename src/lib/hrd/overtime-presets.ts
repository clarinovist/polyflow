/**
 * Pilihan cepat form pengajuan lembur (kiosk dan HP). Modul murni, aman di client.
 * Batas jam sama dengan overtime-request-rules.ts; server tetap memvalidasi ulang.
 */

export type OvertimeDay = 'YESTERDAY' | 'TODAY' | 'TOMORROW';
export type OvertimeHourChoice = '1' | '2' | '3' | '4' | 'OTHER';

const MS_PER_DAY = 86_400_000;
const DAY_OFFSET: Record<OvertimeDay, number> = {
    YESTERDAY: -1,
    TODAY: 0,
    TOMORROW: 1,
};

export const OVERTIME_NOTE_MAX_LENGTH = 200;
export const OVERTIME_MIN_HOURS = 0.5;
export const OVERTIME_MAX_HOURS = 12;

export const OVERTIME_DAY_OPTIONS: ReadonlyArray<{
    value: OvertimeDay;
    label: string;
}> = [
    { value: 'YESTERDAY', label: 'Kemarin' },
    { value: 'TODAY', label: 'Hari ini' },
    { value: 'TOMORROW', label: 'Besok' },
];

export const OVERTIME_HOUR_OPTIONS: ReadonlyArray<{
    value: OvertimeHourChoice;
    label: string;
}> = [
    { value: '1', label: '1 jam' },
    { value: '2', label: '2 jam' },
    { value: '3', label: '3 jam' },
    { value: '4', label: '4 jam' },
    { value: 'OTHER', label: 'Lainnya' },
];

/** Tanggal 'YYYY-MM-DD' untuk pilihan hari, relatif ke hari ini (WIB). */
export function resolveOvertimeDay(day: OvertimeDay, todayWib: string): string {
    const base = new Date(`${todayWib}T00:00:00.000Z`).getTime();
    return new Date(base + DAY_OFFSET[day] * MS_PER_DAY)
        .toISOString()
        .slice(0, 10);
}

/** "1,5" atau "1.5" -> 1.5; null bila bukan kelipatan setengah jam dalam batas. */
export function parseOvertimeHours(text: string): number | null {
    const value = Number(text.trim().replace(',', '.'));
    if (!Number.isFinite(value)) return null;
    if (value < OVERTIME_MIN_HOURS || value > OVERTIME_MAX_HOURS) return null;
    return Number.isInteger(value * 2) ? value : null;
}

/** Jam dari pilihan cepat atau isian "Lainnya". */
export function resolveOvertimeHours(
    choice: OvertimeHourChoice | null,
    otherText: string,
): number | null {
    if (choice === null) return null;
    if (choice === 'OTHER') return parseOvertimeHours(otherText);
    return Number(choice);
}

export function formatOvertimeHours(hours: number): string {
    return `${hours.toLocaleString('id-ID', { maximumFractionDigits: 2 })} jam`;
}

export function formatOvertimeDate(isoDate: string): string {
    return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    });
}
