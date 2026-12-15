/** Draf potongan kasbon minggu ini: baris formulir dari rekap gaji, tanpa akses server. */

import { formatIdr } from '@/components/hrd/payslipFormat';
import type { WeeklyPayroll } from '@/services/hrd/payroll-service';
import type { WeeklyLoanLine } from '@/services/hrd/weekly-loan-deduction';

export interface LoanDeductionEntry {
    employeeName: string;
    /** Gaji diterima minggu ini sebelum dikurangi kasbon. */
    payBeforeLoan: number;
    line: WeeklyLoanLine;
}

/** Jumlah per kasbon; null = kolom kosong, artinya tidak dipotong. */
export type DraftAmounts = Readonly<Record<string, number | null>>;

export interface AmountIssue {
    /** true = tidak bisa disimpan; false = boleh setelah dikonfirmasi. */
    isBlocking: boolean;
    message: string;
}

function toCents(value: number): number {
    return Math.round(value * 100) / 100;
}

export function toLoanDeductionEntries(
    rows: readonly WeeklyPayroll[],
): LoanDeductionEntry[] {
    return rows.flatMap((row) =>
        row.loans
            .filter((line) => line.status === 'ACTIVE' || line.deducted > 0)
            .map((line) => ({
                employeeName: row.employeeName,
                payBeforeLoan: toCents(row.netPay + row.loanDeduction),
                line,
            })),
    );
}

/** Kosong sampai HRD mengisinya, kecuali yang sudah dicatat. */
export function initialAmounts(
    entries: readonly LoanDeductionEntry[],
): DraftAmounts {
    return Object.fromEntries(
        entries.map(({ line }) => [line.loanId, line.deducted || null]),
    );
}

/** Mengisi kolom yang masih kosong dengan cicilan; isian yang sudah ada dibiarkan. */
export function withSuggestions(
    entries: readonly LoanDeductionEntry[],
    amounts: DraftAmounts,
): DraftAmounts {
    return Object.fromEntries(
        entries.map(({ line }) => [
            line.loanId,
            amounts[line.loanId] ?? (line.suggested || null),
        ]),
    );
}

/** Isian menjadi jumlah potongan; kosong, nol, dan negatif berarti tidak dipotong. */
export function toDraftAmount(value: number | null): number | null {
    return value !== null && value > 0 ? toCents(value) : null;
}

export function changedItems(
    entries: readonly LoanDeductionEntry[],
    amounts: DraftAmounts,
): { loanId: string; previousAmount: number; amount: number }[] {
    return entries
        .map(({ line }) => ({
            loanId: line.loanId,
            previousAmount: line.deducted,
            amount: amounts[line.loanId] ?? 0,
        }))
        .filter((item) => item.amount !== item.previousAmount);
}

export function amountIssue(
    { line, payBeforeLoan }: LoanDeductionEntry,
    amount: number | null,
): AmountIssue | null {
    if (amount === null) return null;
    const maximum = toCents(line.remainingBalance + line.deducted);
    if (amount > maximum) {
        return {
            isBlocking: true,
            message: `Melebihi sisa kasbon (maksimal ${formatIdr(maximum)})`,
        };
    }
    if (amount > payBeforeLoan) {
        return { isBlocking: false, message: 'Melebihi gaji minggu ini' };
    }
    return null;
}
