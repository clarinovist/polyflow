/** Libur perusahaan pada gaji mingguan. Murni, tanpa DB. */

import { round2 } from './payroll-monthly-math';

export interface WeeklyHoliday {
    /** YYYY-MM-DD. */
    date: string;
    name: string;
    isPaid: boolean;
    /** Tarif harian saat libur dicatat; 0 bila tidak ada. */
    dailyRate: number;
}

export function findHoliday(
    holidays: readonly WeeklyHoliday[] | undefined,
    date: string,
): WeeklyHoliday | null {
    return holidays?.find((holiday) => holiday.date === date) ?? null;
}

/** Libur dibayar satu kali upah harian, hanya untuk karyawan harian. */
export function holidayPayOf(
    holiday: WeeklyHoliday | null,
    isDaily: boolean,
): number {
    return holiday?.isPaid && isDaily ? round2(holiday.dailyRate) : 0;
}
