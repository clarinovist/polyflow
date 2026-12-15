/**
 * Mencatat potongan kasbon gaji mingguan. Nilai yang dikirim adalah "potongan untuk
 * minggu ini", bukan tambahan: menyimpan ulang tidak memotong dua kali dan 0 membatalkan.
 * Semua baris dan auditnya ditulis di satu transaksi. Otorisasi dilakukan pemanggil.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { reverseLoanPayment, settleLoanIfPaidOff } from './payroll-loan-tx';
import { round2 } from './payroll-monthly-math';
import { wibDateFrom } from './shift-window';
import { parseIsoDateParam } from './week-range';
import {
    describePayWeekPeriod,
    weeklyDeductionDate,
    type PayWeek,
} from './weekly-loan-deduction';
import { WEEKLY_PAID_TYPES } from './weekly-loan-deduction-reader';
import { payWeekFor } from './weekly-payroll-policy';
import { readWeeklyPayrollSettings } from './weekly-payroll-policy-reader';

export const WEEKLY_LOAN_DEDUCTION_AUDIT_ACTION = 'WEEKLY_LOAN_DEDUCTION_SAVED';

const MAX_ITEMS = 500;
const MAX_ID_LENGTH = 100;
/** Batas kolom Decimal(12,2). */
const MAX_AMOUNT = 9_999_999_999;
const SAVE_TX_TIMEOUT_MS = 30_000;
/** Unik dilanggar, baris sudah dihapus, atau transaksi bertabrakan: data berubah di tengah jalan. */
const CONCURRENT_CHANGE_CODES: ReadonlySet<unknown> = new Set([
    'P2002',
    'P2025',
    'P2034',
]);
const RELOAD_HINT = 'sudah diubah di tempat lain. Muat ulang halaman.';

const amountSchema = z
    .number()
    .min(0)
    .max(MAX_AMOUNT)
    .refine((value) => round2(value) === value, 'Maksimal dua desimal');

const inputSchema = z.object({
    weekStart: z
        .string()
        .refine((value) => parseIsoDateParam(value) !== undefined),
    items: z
        .array(
            z.object({
                loanId: z.string().min(1).max(MAX_ID_LENGTH),
                /** Potongan yang terlihat di layar saat diubah. */
                previousAmount: amountSchema,
                amount: amountSchema,
            }),
        )
        .min(1)
        .max(MAX_ITEMS)
        .refine(
            (items) =>
                new Set(items.map((item) => item.loanId)).size === items.length,
            'Kasbon tidak boleh ganda',
        ),
});

type DeductionInput = z.infer<typeof inputSchema>;
type DeductionItem = DeductionInput['items'][number];

function parseInput(input: unknown): DeductionInput {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) {
        throw new ValidationError('Potongan kasbon tidak valid', {
            issues: parsed.error.issues.map((issue) => ({
                path: issue.path.map(String).join('.'),
                message: issue.message,
            })),
        });
    }
    return parsed.data;
}

/** Minggu dihitung ulang dari aturan tenant, tidak dipercaya dari layar. */
function resolveStartedWeek(
    weekStart: string,
    weekStartDay: number,
    today: Date,
): PayWeek {
    const week = payWeekFor(new Date(weekStart), { weekStartDay });
    if (week.weekStart.toISOString().slice(0, 10) !== weekStart) {
        throw new BusinessRuleError(
            'Tanggal ini bukan awal minggu gajian menurut aturan sekarang. Muat ulang halaman.',
        );
    }
    if (week.weekStart > today) {
        throw new BusinessRuleError('Minggu gajian ini belum dimulai');
    }
    return week;
}

function loadLoans(
    tx: Prisma.TransactionClient,
    items: readonly DeductionItem[],
    { weekStart, weekEnd }: PayWeek,
) {
    return tx.employeeLoan.findMany({
        where: { id: { in: items.map((item) => item.loanId) } },
        select: {
            id: true,
            loanNumber: true,
            date: true,
            status: true,
            employee: { select: { name: true, payType: true } },
            payments: {
                where: { payrollWeekStart: { gte: weekStart, lte: weekEnd } },
                select: { id: true, amount: true },
            },
        },
    });
}

type LoanRow = Awaited<ReturnType<typeof loadLoans>>[number];

function assertDeductible(loan: LoanRow, week: PayWeek): void {
    if (!WEEKLY_PAID_TYPES.includes(loan.employee.payType)) {
        throw new BusinessRuleError(
            `Kasbon ${loan.loanNumber} milik karyawan bulanan; potongannya lewat slip gaji bulanan`,
        );
    }
    if (loan.date > week.weekEnd) {
        throw new BusinessRuleError(
            `Kasbon ${loan.loanNumber} dibuat setelah minggu gajian ini`,
        );
    }
    if (loan.status === 'DEFAULTED') {
        throw new BusinessRuleError(
            `Kasbon ${loan.loanNumber} berstatus macet; potongannya hanya bisa dikosongkan`,
        );
    }
}

async function recordDeduction(
    tx: Prisma.TransactionClient,
    loan: LoanRow,
    amount: number,
    week: PayWeek,
    today: Date,
): Promise<void> {
    const claimed = await tx.employeeLoan.updateMany({
        where: {
            id: loan.id,
            status: 'ACTIVE',
            remainingBalance: { gte: amount },
        },
        data: { remainingBalance: { decrement: amount } },
    });
    if (claimed.count !== 1) {
        throw new BusinessRuleError(
            `Potongan kasbon ${loan.loanNumber} (${loan.employee.name}) melebihi sisa kasbonnya`,
        );
    }
    await tx.employeeLoanPayment.create({
        data: {
            loanId: loan.id,
            payslipId: null,
            payrollWeekStart: week.weekStart,
            amount,
            date: weeklyDeductionDate(week, today),
            notes: `Potongan gaji mingguan ${describePayWeekPeriod(week)}`,
        },
    });
    await settleLoanIfPaidOff(tx, loan.id);
}

/** Mengembalikan true bila ada yang berubah. */
async function saveItem(
    tx: Prisma.TransactionClient,
    item: DeductionItem,
    loan: LoanRow,
    context: { week: PayWeek; today: Date; userId: string },
): Promise<boolean> {
    const { week, today, userId } = context;
    const before = round2(
        loan.payments.reduce((total, p) => total + Number(p.amount), 0),
    );
    if (before === item.amount) return false;
    if (before !== item.previousAmount) {
        throw new BusinessRuleError(
            `Potongan kasbon ${loan.loanNumber} ${RELOAD_HINT}`,
        );
    }
    if (item.amount > 0) assertDeductible(loan, week);

    for (const payment of loan.payments) {
        await reverseLoanPayment(tx, { ...payment, loan: { id: loan.id } });
    }
    if (item.amount > 0) {
        await recordDeduction(tx, loan, item.amount, week, today);
    }
    await logActivity({
        userId,
        action: WEEKLY_LOAN_DEDUCTION_AUDIT_ACTION,
        entityType: 'EmployeeLoan',
        entityId: loan.id,
        details: `Potongan kasbon ${loan.loanNumber} gaji mingguan ${describePayWeekPeriod(week)}: ${before} → ${item.amount}`,
        changes: {
            weekStart: week.weekStart.toISOString().slice(0, 10),
            before,
            after: item.amount,
        },
        tx,
    });
    return true;
}

function isConcurrentChange(error: unknown): boolean {
    return (
        error instanceof Error &&
        'code' in error &&
        CONCURRENT_CHANGE_CODES.has(error.code)
    );
}

export async function saveWeeklyLoanDeductions(
    db: PrismaClient,
    input: unknown,
    userId: string,
    now: Date = new Date(),
): Promise<{ changed: number }> {
    const { weekStart, items } = parseInput(input);
    const { policy } = await readWeeklyPayrollSettings(db);
    const today = wibDateFrom(now);
    const week = resolveStartedWeek(weekStart, policy.weekStartDay, today);
    // Urutan kunci tetap supaya dua penyimpanan bersamaan tidak saling menunggu.
    const ordered = [...items].sort((a, b) => (a.loanId < b.loanId ? -1 : 1));

    try {
        return await db.$transaction(
            async (tx) => {
                const loans = new Map(
                    (await loadLoans(tx, ordered, week)).map((l) => [l.id, l]),
                );
                if (loans.size !== ordered.length) {
                    throw new ValidationError('Kasbon tidak ditemukan');
                }
                let changed = 0;
                for (const item of ordered) {
                    const loan = loans.get(item.loanId)!;
                    const isChanged = await saveItem(tx, item, loan, {
                        week,
                        today,
                        userId,
                    });
                    if (isChanged) changed += 1;
                }
                return { changed };
            },
            { timeout: SAVE_TX_TIMEOUT_MS },
        );
    } catch (error) {
        if (isConcurrentChange(error)) {
            throw new BusinessRuleError(
                `Potongan kasbon minggu ini ${RELOAD_HINT}`,
            );
        }
        throw error;
    }
}
