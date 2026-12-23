/**
 * Bentuk slip gaji mingguan per karyawan untuk layar cetak, disusun dari hasil
 * PayrollService. Murni: tidak menghitung ulang uang, hanya memilih baris dan label.
 *
 * Susunan mengikuti slip HRD: baris per hari (Perhari, Lembur, Nominal; borongan:
 * Kg, Tarif, Nominal), premi hadir, total, pembulatan, potongan, gaji yang diterima.
 */

import type { LeaveType } from '@prisma/client';
import { sumQuantities } from '@/lib/utils/utils';
import type { WeeklyPayroll } from './payroll-service';
import {
    DEDUCTIBLE_LEAVE_TYPES,
    PAID_LEAVE_TYPES,
} from './payroll-attendance-basis';
import { round2 } from './payroll-monthly-math';
import type { WeeklyPayrollDay } from './weekly-payroll-days';
import {
    describeAttendanceBonusShortfall,
    type WeeklyDayStatus,
} from './weekly-payroll-policy';
import { isSundayDateKey } from './weekly-sunday-work';

const LEAVE_LABELS: Record<LeaveType, string> = {
    ANNUAL: 'Cuti',
    SICK: 'Sakit',
    MATERNITY: 'Cuti melahirkan',
    PERMISSION: 'Izin',
    UNPAID: 'Izin tanpa upah',
    OTHER: 'Izin',
};
const GENERIC_LEAVE_LABEL = 'Izin';
const ABSENT_LABEL = 'Alpa';
const OPEN_DAY_LABEL = 'Absen pulang belum tercatat';

const NO_RECORD_LABEL = 'Tanpa keterangan';
const HOLIDAY_LABEL = 'Libur';
const SUNDAY_DOUBLE_LABEL = 'Minggu 2x';

/** Catatan kehadiran (hadir, izin, atau alpa): selalu tampil dan membuat slip dicetak. */
const SLIP_ROW_STATUSES: readonly WeeklyDayStatus[] = [
    'PRESENT',
    'PAID_LEAVE',
    'UNPAID_LEAVE',
    'LEAVE',
    'ABSENT',
];

export interface WeeklyPayslipRow {
    /** YYYY-MM-DD. */
    date: string;
    /**
     * true bila hari itu punya upah (hadir atau bernominal): kolom Perhari dan
     * Lembur (borongan: Kg dan Tarif) dicetak. false: keterangan dicetak di kolom itu
     * sebagai gantinya.
     */
    hasWage: boolean;
    /**
     * Keterangan baris: jenis izin, "Alpa", "Tanpa keterangan" (hari kerja tanpa
     * catatan), atau catatan hari hadir; null bila tidak ada.
     */
    note: string | null;
    isLate: boolean;
    /**
     * Kolom "Perhari": upah harian, atau upah borongan untuk karyawan borongan
     * (slip borongan tidak mencetaknya karena sama dengan Nominal).
     */
    dailyWage: number;
    /** Kolom "Lembur". */
    overtimePay: number;
    /** Kolom "Nominal". */
    amount: number;
    /** Kolom "Kg": kg yang dibayar; null untuk karyawan bukan borongan. */
    quantityKg: number | null;
    /** Kolom "Tarif": null untuk bukan borongan atau hari tanpa satu tarif. */
    ratePerKg: number | null;
}

export interface WeeklyPayslipBonusLine {
    amount: number;
    /** Alasan premi tidak diterima; null bila diterima. */
    note: string | null;
}

export interface WeeklyPayslipView {
    employeeId: string;
    employeeName: string;
    employeeCode: string;
    payType: WeeklyPayroll['payType'];
    /** YYYY-MM-DD. */
    weekStart: string;
    weekEnd: string;
    rows: WeeklyPayslipRow[];
    /** Total kg yang dibayar minggu ini; null untuk karyawan bukan borongan. */
    totalKg: number | null;
    /** null = karyawan bukan penerima premi hadir (baris tidak ditampilkan). */
    attendanceBonus: WeeklyPayslipBonusLine | null;
    /** Upah kerja + premi hadir, sebelum pembulatan. */
    total: number;
    /** Total setelah pembulatan. */
    roundedTotal: number;
    bpjsDeduction: number;
    loanDeduction: number;
    netPay: number;
    /** Sisa kasbon di akhir minggu ini; null bila tidak punya kasbon. */
    loanBalance: number | null;
    /** Ada kasbon aktif yang belum dipotong atau dibayar minggu ini. */
    isLoanDeductionPending: boolean;
}

function leaveLabel(
    leaveTypes: readonly LeaveType[],
    candidates: readonly LeaveType[],
): string {
    const type = leaveTypes.find((t) => candidates.includes(t));
    return type ? LEAVE_LABELS[type] : GENERIC_LEAVE_LABEL;
}

/**
 * Hari tampil di slip bila ada catatan kehadiran, libur perusahaan, ada nominal,
 * atau hari kerja (bukan Minggu) yang belum ada catatannya; hari yang belum tiba
 * dan Minggu kosong dilewati.
 */
function isRowShown(day: WeeklyPayrollDay): boolean {
    if (SLIP_ROW_STATUSES.includes(day.status) || day.amount !== 0) return true;
    if (day.status === 'HOLIDAY') return true;
    return day.status === 'NO_RECORD' && !isSundayDateKey(day.date);
}

function statusNote(day: WeeklyPayrollDay): string | null {
    switch (day.status) {
        case 'PAID_LEAVE':
            return leaveLabel(day.leaveTypes, PAID_LEAVE_TYPES);
        case 'UNPAID_LEAVE':
            return leaveLabel(day.leaveTypes, DEDUCTIBLE_LEAVE_TYPES);
        case 'LEAVE':
            return GENERIC_LEAVE_LABEL;
        case 'ABSENT':
            return ABSENT_LABEL;
        case 'HOLIDAY':
            return `${HOLIDAY_LABEL}: ${day.holidayName}`;
        case 'PRESENT':
            return day.actualHours === null ? OPEN_DAY_LABEL : null;
        case 'NO_RECORD':
            return day.amount !== 0 ? null : NO_RECORD_LABEL;
        default:
            return null;
    }
}

function rowNote(day: WeeklyPayrollDay): string | null {
    const notes = [
        statusNote(day),
        day.isSundayDouble ? SUNDAY_DOUBLE_LABEL : null,
    ].filter((note): note is string => note !== null);
    return notes.length > 0 ? notes.join(', ') : null;
}

function toRow(day: WeeklyPayrollDay, isPiece: boolean): WeeklyPayslipRow {
    return {
        date: day.date,
        hasWage: day.status === 'PRESENT' || day.amount !== 0,
        note: rowNote(day),
        isLate: day.isLate,
        // Libur dibayar dicetak di kolom "Perhari" supaya baris tetap berjumlah.
        dailyWage: isPiece
            ? day.pieceEarnings
            : round2(day.dailyWage + day.holidayPay),
        overtimePay: isPiece ? 0 : day.overtimePay,
        amount: day.amount,
        quantityKg: isPiece ? day.pieceKg : null,
        ratePerKg: isPiece ? day.pieceRate : null,
    };
}

function bonusLine(payroll: WeeklyPayroll): WeeklyPayslipBonusLine | null {
    if (payroll.attendanceBonusStatus === 'EARNED') {
        return { amount: payroll.attendanceBonus, note: null };
    }
    const note = describeAttendanceBonusShortfall(
        payroll.attendanceBonusStatus,
    );
    return note ? { amount: 0, note } : null;
}

export function buildWeeklyPayslip(payroll: WeeklyPayroll): WeeklyPayslipView {
    const isPiece = payroll.payType === 'PIECE';
    return {
        employeeId: payroll.employeeId,
        employeeName: payroll.employeeName,
        employeeCode: payroll.employeeCode,
        payType: payroll.payType,
        weekStart: payroll.weekStart.toISOString().slice(0, 10),
        weekEnd: payroll.weekEnd.toISOString().slice(0, 10),
        rows: payroll.days.filter(isRowShown).map((day) => toRow(day, isPiece)),
        totalKg: isPiece
            ? sumQuantities(payroll.days.map((day) => day.pieceKg))
            : null,
        attendanceBonus: bonusLine(payroll),
        total: round2(payroll.totalEarnings + payroll.attendanceBonus),
        roundedTotal: payroll.grossPay,
        bpjsDeduction: payroll.bpjsDeduction,
        loanDeduction: payroll.loanDeduction,
        netPay: payroll.netPay,
        loanBalance:
            payroll.loans.length === 0
                ? null
                : round2(
                      payroll.loans.reduce(
                          (total, loan) => total + loan.balanceAfterWeek,
                          0,
                      ),
                  ),
        isLoanDeductionPending: payroll.loans.some(
            (loan) => loan.suggested > 0,
        ),
    };
}

/** Slip dicetak hanya untuk karyawan harian/borongan yang punya catatan minggu itu. */
export function hasWeeklyPayslip(payroll: WeeklyPayroll): boolean {
    if (payroll.payType === 'MONTHLY') return false;
    return (
        payroll.netPay !== 0 ||
        payroll.loanDeduction !== 0 ||
        // Libur tanpa upah saja tidak cukup untuk mencetak slip.
        payroll.days.some(
            (day) =>
                SLIP_ROW_STATUSES.includes(day.status) || day.holidayPay > 0,
        )
    );
}

export function buildWeeklyPayslips(
    payrolls: readonly WeeklyPayroll[],
): WeeklyPayslipView[] {
    return payrolls.filter(hasWeeklyPayslip).map(buildWeeklyPayslip);
}
