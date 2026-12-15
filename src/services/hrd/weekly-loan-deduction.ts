/**
 * Potongan kasbon di gaji mingguan: perhitungan murni untuk rekap dan slip.
 *
 * HRD mencatat potongan per minggu gajian. Yang belum dicatat hanya menjadi usulan
 * dan tidak mengurangi gaji, jadi tanpa catatan semua angka sama seperti sebelumnya.
 */

import type { LoanRepaymentType, LoanStatus } from '@prisma/client';
import { nextDeductionAmount, round2 } from './payroll-monthly-math';
import { wibDateFrom } from './shift-window';

export interface PayWeek {
    weekStart: Date;
    weekEnd: Date;
}

export interface LoanPaymentInput {
    amount: number;
    date: Date;
    /** Hari pertama minggu gajian; null untuk pembayaran manual dan slip bulanan. */
    payrollWeekStart: Date | null;
}

export interface WeeklyLoanInput {
    id: string;
    loanNumber: string;
    status: LoanStatus;
    repaymentType: LoanRepaymentType;
    date: Date;
    installmentAmount: number | null;
    remainingBalance: number;
    /** Pembayaran sejak awal minggu ini (yang lebih lama tidak memengaruhi hitungan). */
    payments: readonly LoanPaymentInput[];
}

export interface WeeklyLoanLine {
    loanId: string;
    loanNumber: string;
    status: LoanStatus;
    installmentAmount: number | null;
    /** Potongan yang sudah dicatat untuk minggu ini; mengurangi gaji diterima. */
    deducted: number;
    /** Pembayaran di minggu ini yang bukan potongan gaji mingguan. */
    paidElsewhere: number;
    /** Usulan potongan; 0 bila minggu ini sudah dipotong atau dibayar. */
    suggested: number;
    /** Sisa kasbon saat ini. */
    remainingBalance: number;
    /** Sisa di akhir minggu ini, supaya slip lama yang dicetak ulang tetap benar. */
    balanceAfterWeek: number;
}

const PERIOD_DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

function sumAmounts(payments: readonly LoanPaymentInput[]): number {
    return round2(payments.reduce((total, p) => total + p.amount, 0));
}

/** Potongan gaji ikut minggu gajiannya; pembayaran lain ikut tanggal WIB-nya. */
function anchorDate(payment: LoanPaymentInput): Date {
    return payment.payrollWeekStart ?? wibDateFrom(payment.date);
}

export function toWeeklyLoanLine(
    loan: WeeklyLoanInput,
    { weekStart, weekEnd }: PayWeek,
): WeeklyLoanLine {
    const inWeek = loan.payments.filter((p) => {
        const anchor = anchorDate(p);
        return anchor >= weekStart && anchor <= weekEnd;
    });
    const afterWeek = loan.payments.filter((p) => anchorDate(p) > weekEnd);
    const deducted = sumAmounts(inWeek.filter((p) => p.payrollWeekStart));
    const paidElsewhere = sumAmounts(inWeek.filter((p) => !p.payrollWeekStart));
    const isOpen =
        loan.status === 'ACTIVE' && deducted === 0 && paidElsewhere === 0;

    return {
        loanId: loan.id,
        loanNumber: loan.loanNumber,
        status: loan.status,
        installmentAmount: loan.installmentAmount,
        deducted,
        paidElsewhere,
        suggested: isOpen
            ? nextDeductionAmount(
                  loan,
                  weekEnd.getUTCFullYear(),
                  weekEnd.getUTCMonth() + 1,
              )
            : 0,
        remainingBalance: loan.remainingBalance,
        balanceAfterWeek: round2(loan.remainingBalance + sumAmounts(afterWeek)),
    };
}

/** Jumlah potongan kasbon yang sudah dicatat untuk minggu itu. */
export function totalDeducted(lines: readonly WeeklyLoanLine[]): number {
    return round2(lines.reduce((total, line) => total + line.deducted, 0));
}

/** Tanggal pembayaran: hari ini, atau hari terakhir minggu itu bila sudah lewat. */
export function weeklyDeductionDate({ weekEnd }: PayWeek, today: Date): Date {
    const lastDay = new Date(
        Date.UTC(
            weekEnd.getUTCFullYear(),
            weekEnd.getUTCMonth(),
            weekEnd.getUTCDate(),
        ),
    );
    return today < lastDay ? today : lastDay;
}

/** Mis. "14 Des 2026 – 20 Des 2026". */
export function describePayWeekPeriod({ weekStart, weekEnd }: PayWeek): string {
    return `${PERIOD_DATE_FORMAT.format(weekStart)} – ${PERIOD_DATE_FORMAT.format(weekEnd)}`;
}
