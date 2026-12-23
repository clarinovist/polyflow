/**
 * Baris per tanggal untuk satu minggu gajian (slip mingguan + syarat premi hadir).
 *
 * Murni, tanpa DB. Klasifikasi hari memakai `classifyDay` yang sama dengan basis
 * absensi gaji bulanan supaya izin/alpa terbaca konsisten; bedanya, hari Minggu
 * tidak dikecualikan (shift bergilir bisa jatuh di hari apa pun) dan "hadir"
 * mengikuti status record PRESENT, sama seperti `daysWorked` gaji mingguan.
 */

import type { LeaveType } from '@prisma/client';
import { sumQuantities } from '@/lib/utils/utils';
import {
    classifyDay,
    coveringLeaveTypes,
    type ApprovedLeaveInput,
    type DayOutcome,
    type DayRecordFlags,
} from './payroll-attendance-basis';
import { round2 } from './payroll-monthly-math';
import { isLateForShift } from './shift-window';
import {
    findHoliday,
    holidayPayOf,
    type WeeklyHoliday,
} from './weekly-holiday';
import type { WeeklyDayStatus } from './weekly-payroll-policy';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const sum = (values: readonly number[]) =>
    values.reduce((total, value) => total + value, 0);

const STATUS_BY_OUTCOME: Record<DayOutcome, WeeklyDayStatus> = {
    present: 'PRESENT',
    paidLeave: 'PAID_LEAVE',
    deductibleLeave: 'UNPAID_LEAVE',
    unlinkedLeave: 'LEAVE',
    absent: 'ABSENT',
    missing: 'NO_RECORD',
    none: 'UPCOMING',
};

export interface WeeklyDayRecordInput {
    /** Date-only (UTC midnight), seperti AttendanceRecord.workDate. */
    workDate: Date;
    status: string;
    clockInAt: Date | null;
    /** Sesi kedua di tanggal yang sama. */
    isOvertimeShift: boolean;
    /** "HH:MM"; null bila tidak diketahui. */
    shiftStartTime: string | null;
    actualHours: number | null;
    /** Upah harian setelah aturan diterapkan. */
    dailyWage: number;
    /** true bila upah harian record ini dibayar 2x karena hari Minggu. */
    isSundayDouble?: boolean;
    /** Upah lembur setelah aturan diterapkan. */
    overtimePay: number;
}

export interface WeeklyDayPieceInput {
    /** YYYY-MM-DD (WIB). */
    date: string;
    /** Upah borongan yang dibayar. */
    earnings: number;
    /** Kg yang dibayar. */
    quantityKg: number;
    /** Tarif per kg baris ini. */
    ratePerKg: number;
}

export interface WeeklyPayrollDay {
    /** YYYY-MM-DD. */
    date: string;
    status: WeeklyDayStatus;
    /** Status hari itu seandainya bukan libur perusahaan (mis. sedang izin). */
    statusWithoutHoliday: WeeklyDayStatus;
    isLate: boolean;
    /** Izin APPROVED yang menaungi tanggal ini. */
    leaveTypes: LeaveType[];
    actualHours: number | null;
    dailyWage: number;
    overtimePay: number;
    pieceEarnings: number;
    /** Kg borongan yang dibayar hari itu; 0 bila tidak ada. */
    pieceKg: number;
    /** Tarif tunggal hari itu; null bila tidak ada atau bukan satu tarif. */
    pieceRate: number | null;
    /** Nama libur perusahaan; null kecuali status HOLIDAY. */
    holidayName: string | null;
    /** Upah libur dibayar (karyawan harian); 0 selain itu. */
    holidayPay: number;
    isSundayDouble: boolean;
    /** dailyWage + overtimePay + holidayPay, atau pieceEarnings untuk borongan. */
    amount: number;
}

export interface BuildWeeklyDaysInput {
    weekStart: Date;
    weekEnd: Date;
    /** Tanggal hari ini (WIB) pada tengah malam UTC. */
    today: Date;
    /** Tanggal masuk (WIB) pada tengah malam UTC. */
    joinDate: Date | null;
    records: readonly WeeklyDayRecordInput[];
    leaves: readonly ApprovedLeaveInput[];
    pieceLines: readonly WeeklyDayPieceInput[];
    lateGraceMinutes: number;
    isPiece: boolean;
    /** Karyawan harian: satu-satunya yang dibayar di hari libur. */
    isDaily?: boolean;
    /** Libur perusahaan karyawan ini di minggu gajian. */
    holidays?: readonly WeeklyHoliday[];
}

function utcDateOnly(date: Date): number {
    return Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
    );
}

function recordFlags(
    records: readonly WeeklyDayRecordInput[],
): DayRecordFlags | undefined {
    if (records.length === 0) return undefined;
    return {
        hasClockIn: records.some((r) => r.status === 'PRESENT'),
        hasAbsent: records.some((r) => r.status === 'ABSENT'),
        hasOnLeave: records.some((r) => r.status === 'ON_LEAVE'),
    };
}

function isLateArrival(
    record: WeeklyDayRecordInput,
    date: string,
    graceMinutes: number,
): boolean {
    if (record.status !== 'PRESENT' || record.isOvertimeShift) return false;
    if (!record.clockInAt || !record.shiftStartTime) return false;
    return isLateForShift(
        record.clockInAt,
        date,
        record.shiftStartTime,
        graceMinutes,
    );
}

/**
 * Tarif hari itu, hanya bila semua baris bertarif sama dan kg x tarif tepat
 * sama dengan upahnya, sehingga angka di slip bisa dihitung ulang oleh pembaca.
 */
function singlePieceRate(
    lines: readonly WeeklyDayPieceInput[],
    kg: number,
    earnings: number,
): number | null {
    const [first] = lines;
    if (!first) return null;
    const rate = first.ratePerKg;
    const isShared = lines.every((line) => line.ratePerKg === rate);
    return isShared && round2(kg * rate) === earnings ? rate : null;
}

/** Upah, kg, dan tarif borongan yang dibayar pada satu tanggal. */
function pieceTotals(
    lines: readonly WeeklyDayPieceInput[],
    date: string,
): Pick<WeeklyPayrollDay, 'pieceEarnings' | 'pieceKg' | 'pieceRate'> {
    const dayLines = lines.filter((line) => line.date === date);
    const pieceEarnings = round2(sum(dayLines.map((line) => line.earnings)));
    // Kg tersimpan 4 desimal: jangan dibulatkan ke 2 desimal.
    const pieceKg = sumQuantities(dayLines.map((line) => line.quantityKg));
    return {
        pieceEarnings,
        pieceKg,
        pieceRate: singlePieceRate(dayLines, pieceKg, pieceEarnings),
    };
}

function buildDay(input: BuildWeeklyDaysInput, time: number): WeeklyPayrollDay {
    const day = new Date(time);
    const date = day.toISOString().slice(0, 10);
    const records = input.records.filter(
        (r) => utcDateOnly(r.workDate) === time,
    );
    const leaveTypes = coveringLeaveTypes(input.leaves, day);
    const joinTime = input.joinDate ? input.joinDate.getTime() : -Infinity;
    const isElapsed = time <= input.today.getTime() && time >= joinTime;
    const outcome = classifyDay(
        day,
        recordFlags(records),
        leaveTypes,
        isElapsed,
    );
    // Hadir mengalahkan libur; libur mengalahkan izin, alpa, dan tanpa catatan.
    const holiday =
        isElapsed && outcome !== 'present'
            ? findHoliday(input.holidays, date)
            : null;
    const holidayPay = holidayPayOf(holiday, input.isDaily === true);
    const workedHours = records
        .filter((r) => r.status === 'PRESENT')
        .map((r) => r.actualHours)
        .filter((hours): hours is number => hours !== null);
    const dailyWage = round2(sum(records.map((r) => r.dailyWage)));
    const overtimePay = round2(sum(records.map((r) => r.overtimePay)));
    const { pieceEarnings, pieceKg, pieceRate } = pieceTotals(
        input.pieceLines,
        date,
    );

    return {
        date,
        status: holiday ? 'HOLIDAY' : STATUS_BY_OUTCOME[outcome],
        statusWithoutHoliday: STATUS_BY_OUTCOME[outcome],
        isLate:
            outcome === 'present' &&
            records.some((r) => isLateArrival(r, date, input.lateGraceMinutes)),
        leaveTypes,
        actualHours: workedHours.length > 0 ? round2(sum(workedHours)) : null,
        dailyWage,
        overtimePay,
        pieceEarnings,
        pieceKg,
        pieceRate,
        holidayName: holiday?.name ?? null,
        holidayPay,
        isSundayDouble: records.some((r) => r.isSundayDouble === true),
        amount: input.isPiece
            ? pieceEarnings
            : round2(dailyWage + overtimePay + holidayPay),
    };
}

/** Satu entri per tanggal dari weekStart sampai weekEnd, urut naik. */
export function buildWeeklyDays(
    input: BuildWeeklyDaysInput,
): WeeklyPayrollDay[] {
    const startTime = utcDateOnly(input.weekStart);
    const dayCount =
        Math.round((utcDateOnly(input.weekEnd) - startTime) / MS_PER_DAY) + 1;
    return Array.from({ length: Math.max(dayCount, 0) }, (_, index) =>
        buildDay(input, startTime + index * MS_PER_DAY),
    );
}
