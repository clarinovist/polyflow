/**
 * Aturan "Tambah Kehadiran" oleh HRD (modul murni, tanpa DB): bentuk isian,
 * jam WIB, batas tanggal, konflik/tumpang tindih, dan tarif pada tanggal kerja.
 * Plan: docs/plan/2026-12-24-tambah-kehadiran-hrd.md (lokal).
 */

import type { AttendanceStatus } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import {
    defaultOvertimeHourlyRate,
    isOvernightShift,
    isPreviousDayArrival,
    shiftStartAt,
} from './shift-window';
import {
    OVERTIME_DATE_WINDOW,
    isCalendarDate,
    shiftDate,
} from './overtime-request-rules';

/** Sama dengan jendela lembur HRD: slip yang lebih lama mungkin sudah dibayar. */
export const ATTENDANCE_ENTRY_DAYS_BACK = OVERTIME_DATE_WINDOW.HRD.daysBack;
export const REASON_MIN_LENGTH = 3;
export const REASON_MAX_LENGTH = 200;

const DEFAULT_STANDARD_DAY_HOURS = 8;
const CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const INVALID_INPUT_MESSAGE = 'Isian tambah kehadiran tidak valid';
const REASON_MESSAGE = `Alasan wajib diisi, ${REASON_MIN_LENGTH} sampai ${REASON_MAX_LENGTH} karakter`;

const attendanceEntrySchema = z.object({
    employeeId: z.string().min(1, 'Pilih karyawan'),
    workDate: z.string().refine(isCalendarDate, 'Tanggal tidak valid'),
    workShiftId: z.string().min(1, 'Pilih shift'),
    clockIn: z.string().regex(CLOCK_PATTERN, 'Jam masuk tidak valid'),
    clockOut: z.string().regex(CLOCK_PATTERN, 'Jam pulang tidak valid'),
    reason: z
        .string()
        .trim()
        .min(REASON_MIN_LENGTH, REASON_MESSAGE)
        .max(REASON_MAX_LENGTH, REASON_MESSAGE),
});

export type AttendanceEntryInput = z.infer<typeof attendanceEntrySchema>;

export interface ShiftHours {
    startTime: string;
    endTime: string;
}

export interface EntryTimes {
    clockInAt: Date;
    clockOutAt: Date;
}

export interface ExistingRecord {
    workShiftId: string;
    status: AttendanceStatus;
    clockInAt: Date | null;
    clockOutAt: Date | null;
}

export function parseAttendanceEntry(input: unknown): AttendanceEntryInput {
    const parsed = attendanceEntrySchema.safeParse(input);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    throw new ValidationError(
        issue && issue.code !== 'invalid_type'
            ? issue.message
            : INVALID_INPUT_MESSAGE,
    );
}

/** Tanggal kerja tidak boleh di masa depan atau lewat batas ke belakang (WIB). */
export function assertEntryDate(workDate: string, today: string): void {
    if (workDate > today) {
        throw new BusinessRuleError(
            'Tanggal ini belum tiba, kehadirannya belum bisa ditambahkan',
        );
    }
    if (workDate < shiftDate(today, -ATTENDANCE_ENTRY_DAYS_BACK)) {
        throw new BusinessRuleError(
            `Kehadiran lebih dari ${ATTENDANCE_ENTRY_DAYS_BACK} hari yang lalu tidak bisa ditambahkan`,
        );
    }
}

function wibInstant(date: string, time: string): Date {
    const instant = shiftStartAt(date, time);
    if (!instant) throw new ValidationError('Jam tidak valid');
    return instant;
}

/** Selisih hari tanggal kalender jam masuk terhadap tanggal kerja. */
function clockInDayOffset(clockIn: string, shift: ShiftHours): number {
    const isAfterMidnight =
        isOvernightShift(shift.startTime, shift.endTime) &&
        clockIn < shift.endTime;
    if (isAfterMidnight) return 1;
    return isPreviousDayArrival(clockIn, shift.startTime, shift.endTime)
        ? -1
        : 0;
}

/**
 * Jam `HH:MM` menjadi waktu WIB, kebalikan resolveWorkDate: shift malam yang
 * masuk sebelum jam selesai = lewat tengah malam; shift dini hari yang masuk
 * menjelang tengah malam = hari sebelumnya. Jam pulang yang tidak sesudah jam
 * masuk berarti pulang hari berikutnya.
 */
export function resolveEntryTimes(
    entry: { workDate: string; clockIn: string; clockOut: string },
    shift: ShiftHours,
): EntryTimes {
    const { workDate, clockIn, clockOut } = entry;
    if (clockIn === clockOut) {
        throw new BusinessRuleError(
            'Jam masuk dan jam pulang tidak boleh sama',
        );
    }
    const clockInDate = shiftDate(workDate, clockInDayOffset(clockIn, shift));
    const clockOutDate =
        clockOut < clockIn ? shiftDate(clockInDate, 1) : clockInDate;
    return {
        clockInAt: wibInstant(clockInDate, clockIn),
        clockOutAt: wibInstant(clockOutDate, clockOut),
    };
}

export function assertNotInFuture(clockOutAt: Date, now: Date): void {
    if (clockOutAt.getTime() > now.getTime()) {
        throw new BusinessRuleError('Jam pulang belum lewat. Periksa jamnya');
    }
}

function isOpenSession(record: ExistingRecord): boolean {
    return record.clockInAt !== null && record.clockOutAt === null;
}

/** Pesan penolakan bila record di tanggal kerja yang sama menghalangi. */
export function findSameDayConflict(
    records: readonly ExistingRecord[],
    workShiftId: string,
): string | null {
    if (records.some((r) => r.status === 'ON_LEAVE')) {
        return 'Karyawan tercatat cuti/izin pada tanggal ini';
    }
    if (records.some((r) => r.status === 'ABSENT')) {
        return 'Karyawan sudah ditandai tidak hadir pada tanggal ini';
    }
    if (records.some(isOpenSession)) {
        return 'Masih ada jam masuk tanpa jam pulang di tanggal ini. Gunakan Koreksi Jam';
    }
    if (records.some((r) => r.workShiftId === workShiftId)) {
        return 'Kehadiran shift ini sudah ada. Gunakan Koreksi Jam';
    }
    return null;
}

type TimedRecord = Pick<ExistingRecord, 'status' | 'clockInAt' | 'clockOutAt'>;

function overlaps(times: EntryTimes, record: TimedRecord): boolean {
    if (record.status !== 'PRESENT' || !record.clockInAt) return false;
    const otherIn = record.clockInAt.getTime();
    const start = times.clockInAt.getTime();
    const end = times.clockOutAt.getTime();
    // Sesi terbuka: hanya bentrok bila jam masuknya di dalam rentang baru.
    if (!record.clockOutAt) return otherIn >= start && otherIn < end;
    return start < record.clockOutAt.getTime() && otherIn < end;
}

/** Rentang yang hanya bersentuhan tidak dianggap bertabrakan. */
export function hasTimeOverlap(
    times: EntryTimes,
    records: readonly TimedRecord[],
): boolean {
    return records.some((record) => overlaps(times, record));
}

type Numeric = number | string | { toString(): string } | null;

export interface RateSource {
    payType: string | null;
    dailyRate: Numeric;
    overtimeHourlyRate: Numeric;
    standardDayHours: Numeric;
}

export interface SalaryHistoryRow extends RateSource {
    changedAt: Date;
    changes: unknown;
}

export interface RateSnapshot {
    dailyRate: number;
    overtimeHourlyRate: number;
    standardDayHours: number;
}

/** Nilai field sebelum perubahan di `row`; field yang tidak berubah = nilai baris. */
function valueBefore(row: SalaryHistoryRow, field: keyof RateSource): unknown {
    const changes = (row.changes ?? {}) as Record<string, { from?: unknown }>;
    const change = changes[field];
    return change ? (change.from ?? null) : row[field];
}

/** Baris riwayat = keadaan SESUDAH perubahan (lihat createSalaryHistory). */
function rateSourceOnDate(
    history: readonly SalaryHistoryRow[],
    current: RateSource,
    workDate: string,
): RateSource {
    const dayEnd = new Date(`${shiftDate(workDate, 1)}T00:00:00+07:00`);
    const sorted = [...history].sort(
        (a, b) => a.changedAt.getTime() - b.changedAt.getTime(),
    );
    const before = sorted.filter((row) => row.changedAt < dayEnd).at(-1);
    if (before) return before;
    const after = sorted[0];
    if (!after) return current;
    return {
        payType: valueBefore(after, 'payType') as RateSource['payType'],
        dailyRate: valueBefore(after, 'dailyRate') as Numeric,
        overtimeHourlyRate: valueBefore(after, 'overtimeHourlyRate') as Numeric,
        standardDayHours: valueBefore(after, 'standardDayHours') as Numeric,
    };
}

/** Tarif snapshot yang berlaku pada tanggal kerja. */
export function selectRatesOnDate(
    history: readonly SalaryHistoryRow[],
    current: RateSource,
    workDate: string,
): RateSnapshot {
    const source = rateSourceOnDate(history, current, workDate);
    const hours = Number(source.standardDayHours ?? current.standardDayHours);
    const standardDayHours = hours > 0 ? hours : DEFAULT_STANDARD_DAY_HOURS;
    // Borongan tetap dicatat jamnya, tetapi kehadirannya tidak dibayar.
    if ((source.payType ?? current.payType) === 'PIECE') {
        return { dailyRate: 0, overtimeHourlyRate: 0, standardDayHours };
    }
    const dailyRate = Number(source.dailyRate ?? current.dailyRate ?? 0);
    const overtime = Number(source.overtimeHourlyRate ?? 0);
    return {
        dailyRate,
        overtimeHourlyRate:
            overtime > 0
                ? overtime
                : defaultOvertimeHourlyRate(dailyRate, standardDayHours),
        standardDayHours,
    };
}
