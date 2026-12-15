/** Pembacaan kasbon untuk gaji mingguan, satu query berapa pun jumlah karyawan. */

import type { EmployeePayType, PrismaClient } from '@prisma/client';
import { parseWibDateTime } from './shift-window';
import {
    toWeeklyLoanLine,
    type PayWeek,
    type WeeklyLoanLine,
} from './weekly-loan-deduction';

type LoanDbClient = Pick<PrismaClient, 'employeeLoan'>;

/** Karyawan bulanan dipotong lewat slip bulanan, bukan gaji mingguan. */
export const WEEKLY_PAID_TYPES: EmployeePayType[] = ['DAILY', 'PIECE'];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** Kasbon aktif, dipotong minggu ini, atau baru lunas setelah minggu ini. */
export async function loadWeeklyLoans(
    db: LoanDbClient,
    employeeIds: readonly string[],
    week: PayWeek,
): Promise<Map<string, WeeklyLoanLine[]>> {
    const grouped = new Map<string, WeeklyLoanLine[]>();
    if (employeeIds.length === 0) return grouped;

    const { weekStart, weekEnd } = week;
    const endOfWeekWib = parseWibDateTime(
        `${weekEnd.toISOString().slice(0, 10)}T23:59:59.999`,
    );
    const loans = await db.employeeLoan.findMany({
        where: {
            employeeId: { in: [...employeeIds] },
            date: { lte: weekEnd },
            OR: [
                { status: 'ACTIVE' },
                {
                    payments: {
                        some: {
                            payrollWeekStart: { gte: weekStart, lte: weekEnd },
                        },
                    },
                },
                {
                    status: 'PAID_OFF',
                    payments: {
                        some: {
                            OR: [
                                { payrollWeekStart: { gt: weekEnd } },
                                {
                                    payrollWeekStart: null,
                                    date: { gt: endOfWeekWib },
                                },
                            ],
                        },
                    },
                },
            ],
        },
        select: {
            id: true,
            employeeId: true,
            loanNumber: true,
            status: true,
            repaymentType: true,
            date: true,
            installmentAmount: true,
            remainingBalance: true,
            payments: {
                where: {
                    OR: [
                        { payrollWeekStart: { gte: weekStart } },
                        {
                            payrollWeekStart: null,
                            // Longgar sehari: dini hari WIB masih tanggal kemarin di UTC.
                            date: {
                                gte: new Date(weekStart.getTime() - ONE_DAY_MS),
                            },
                        },
                    ],
                },
                select: { amount: true, date: true, payrollWeekStart: true },
            },
        },
        orderBy: [{ date: 'asc' }, { loanNumber: 'asc' }],
    });

    for (const loan of loans) {
        const line = toWeeklyLoanLine(
            {
                ...loan,
                installmentAmount:
                    loan.installmentAmount === null
                        ? null
                        : Number(loan.installmentAmount),
                remainingBalance: Number(loan.remainingBalance),
                payments: loan.payments.map((p) => ({
                    ...p,
                    amount: Number(p.amount),
                })),
            },
            week,
        );
        grouped.set(loan.employeeId, [
            ...(grouped.get(loan.employeeId) ?? []),
            line,
        ]);
    }
    return grouped;
}

/**
 * Kasbon aktif milik karyawan harian/borongan yang sudah nonaktif. Mereka tidak
 * tampil di rekap gaji, jadi HRD perlu tahu sisanya ditagih lewat halaman Kasbon.
 */
export function countActiveLoansOfInactiveEmployees(
    db: LoanDbClient,
): Promise<number> {
    return db.employeeLoan.count({
        where: {
            status: 'ACTIVE',
            employee: {
                status: { not: 'ACTIVE' },
                payType: { in: WEEKLY_PAID_TYPES },
            },
        },
    });
}
