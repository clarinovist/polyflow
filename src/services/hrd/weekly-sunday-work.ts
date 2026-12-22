/**
 * Upah kerja hari Minggu untuk karyawan harian. Murni, tanpa DB.
 * Tanggalnya tanggal kerja absensi (date-only), jadi sif yang mulai Sabtu malam
 * dihitung hari Sabtu.
 */

import type { WeeklyPayrollPolicy } from './weekly-payroll-policy';
import { round2 } from './payroll-monthly-math';

const SUNDAY = 0;
const SUNDAY_WAGE_MULTIPLIER = 2;

/** `dateKey` = YYYY-MM-DD. */
export function isSundayDateKey(dateKey: string): boolean {
    return new Date(dateKey + 'T00:00:00.000Z').getUTCDay() === SUNDAY;
}

function isDoubleDate(
    dateKey: string,
    rule: WeeklyPayrollPolicy['sundayWork'],
): boolean {
    return (
        rule.mode === 'DOUBLE' &&
        rule.effectiveFrom !== null &&
        dateKey >= rule.effectiveFrom &&
        isSundayDateKey(dateKey)
    );
}

/**
 * Upah harian satu record setelah aturan hari Minggu. `dailyEarnings` sudah
 * melewati aturan upah harian; lembur tidak ikut dikali.
 */
export function applySundayWork(
    record: { dateKey: string; status: string; dailyEarnings: number },
    rule: WeeklyPayrollPolicy['sundayWork'],
): { dailyEarnings: number; isSundayDouble: boolean } {
    const isSundayDouble =
        record.status === 'PRESENT' &&
        record.dailyEarnings > 0 &&
        isDoubleDate(record.dateKey, rule);
    return {
        dailyEarnings: isSundayDouble
            ? round2(record.dailyEarnings * SUNDAY_WAGE_MULTIPLIER)
            : record.dailyEarnings,
        isSundayDouble,
    };
}
