/**
 * Lama kerja karyawan sejak tanggal masuk, dihitung per tanggal kalender WIB.
 * Murni, tanpa efek samping: dipakai direktori karyawan, detail karyawan, dan
 * beranda karyawan (/my).
 */

import { wibDateStringFrom } from '@/services/hrd/shift-window';

const MONTHS_PER_YEAR = 12;

/** Sudah tidak bekerja. Tanggal keluarnya tidak dicatat, jadi lama kerjanya tidak diketahui. */
const ENDED_EMPLOYMENT_STATUSES: readonly string[] = ['RESIGNED', 'TERMINATED'];

const NOT_STARTED_LABEL = 'Belum mulai';
const UNDER_ONE_MONTH_LABEL = 'Kurang dari 1 bulan';

const joinedOnFormat = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
});

export interface TenureSource {
    status: string;
    employmentStatus?: string | null;
    joinDate: Date | string | null | undefined;
}

export interface EmployeeTenure {
    /** Tanggal masuk siap tampil ("12 Jan 2024"); null bila belum diisi. */
    joinedOn: string | null;
    /** "2 tahun 11 bulan"; null bila tanggal masuk belum diisi atau karyawan sudah keluar. */
    duration: string | null;
}

interface CalendarDate {
    year: number;
    /** 1–12. */
    month: number;
    day: number;
}

function toWibCalendarDate(date: Date): CalendarDate {
    const [year, month, day] = wibDateStringFrom(date).split('-').map(Number);
    return { year, month, day };
}

function daysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Bulan yang sudah genap. Bila tanggal masuknya tidak ada di bulan berjalan
 * (masuk tanggal 31, sekarang Februari), bulan genap di hari terakhirnya.
 */
function fullMonthsBetween(from: CalendarDate, to: CalendarDate): number {
    const months =
        (to.year - from.year) * MONTHS_PER_YEAR + (to.month - from.month);
    const dueDay = Math.min(from.day, daysInMonth(to.year, to.month));
    return to.day < dueDay ? months - 1 : months;
}

function durationLabel(months: number): string {
    if (months === 0) return UNDER_ONE_MONTH_LABEL;
    const years = Math.floor(months / MONTHS_PER_YEAR);
    const restMonths = months % MONTHS_PER_YEAR;
    return [
        years > 0 ? `${years} tahun` : null,
        restMonths > 0 ? `${restMonths} bulan` : null,
    ]
        .filter(Boolean)
        .join(' ');
}

function hasLeft(employee: TenureSource): boolean {
    return (
        employee.status !== 'ACTIVE' ||
        ENDED_EMPLOYMENT_STATUSES.includes(employee.employmentStatus ?? '')
    );
}

export function describeTenure(
    employee: TenureSource,
    asOf: Date = new Date(),
): EmployeeTenure {
    const joinDate = employee.joinDate ? new Date(employee.joinDate) : null;
    if (!joinDate || Number.isNaN(joinDate.getTime())) {
        return { joinedOn: null, duration: null };
    }
    const joinedOn = joinedOnFormat.format(joinDate);
    if (hasLeft(employee)) return { joinedOn, duration: null };

    const hasStarted = wibDateStringFrom(joinDate) <= wibDateStringFrom(asOf);
    if (!hasStarted) return { joinedOn, duration: NOT_STARTED_LABEL };

    const months = fullMonthsBetween(
        toWibCalendarDate(joinDate),
        toWibCalendarDate(asOf),
    );
    return { joinedOn, duration: durationLabel(months) };
}
