/**
 * Bentuk slip gaji mingguan per karyawan untuk layar cetak, disusun dari hasil
 * PayrollService. Murni: tidak menghitung ulang uang, hanya memilih baris dan label.
 *
 * Susunan mengikuti slip HRD: baris per hari (Perhari, Lembur, Nominal), premi
 * hadir, total, pembulatan, potongan, gaji yang diterima.
 */

import type { LeaveType } from '@prisma/client';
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

/** Hari yang tampil di slip: hadir, izin, atau alpa. Hari tanpa catatan dilewati. */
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
    isPresent: boolean;
    /** Keterangan baris: jenis izin, "Alpa", atau catatan hari hadir; null bila tidak ada. */
    note: string | null;
    isLate: boolean;
    /** Kolom "Perhari": upah harian, atau upah borongan untuk karyawan borongan. */
    dailyWage: number;
    /** Kolom "Lembur". */
    overtimePay: number;
    /** Kolom "Nominal". */
    amount: number;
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

function rowNote(day: WeeklyPayrollDay): string | null {
    switch (day.status) {
        case 'PAID_LEAVE':
            return leaveLabel(day.leaveTypes, PAID_LEAVE_TYPES);
        case 'UNPAID_LEAVE':
            return leaveLabel(day.leaveTypes, DEDUCTIBLE_LEAVE_TYPES);
        case 'LEAVE':
            return GENERIC_LEAVE_LABEL;
        case 'ABSENT':
            return ABSENT_LABEL;
        case 'PRESENT':
            return day.actualHours === null ? OPEN_DAY_LABEL : null;
        default:
            return null;
    }
}

function toRow(day: WeeklyPayrollDay, isPiece: boolean): WeeklyPayslipRow {
    return {
        date: day.date,
        isPresent: day.status === 'PRESENT',
        note: rowNote(day),
        isLate: day.isLate,
        dailyWage: isPiece ? day.pieceEarnings : day.dailyWage,
        overtimePay: isPiece ? 0 : day.overtimePay,
        amount: day.amount,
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
        rows: payroll.days
            .filter((day) => SLIP_ROW_STATUSES.includes(day.status))
            .map((day) => toRow(day, isPiece)),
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
        payroll.days.some((day) => SLIP_ROW_STATUSES.includes(day.status))
    );
}

export function buildWeeklyPayslips(
    payrolls: readonly WeeklyPayroll[],
): WeeklyPayslipView[] {
    return payrolls.filter(hasWeeklyPayslip).map(buildWeeklyPayslip);
}
