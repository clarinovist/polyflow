import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    countActiveLoansOfInactiveEmployees,
    loadWeeklyLoans,
} from '../weekly-loan-deduction-reader';

const dec = (n: number) => ({ toNumber: () => n, valueOf: () => n });
const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const WEEK = {
    weekStart: utc('2026-12-14'),
    weekEnd: new Date('2026-12-20T23:59:59.999Z'),
};

const db = { employeeLoan: { findMany: vi.fn(), count: vi.fn() } };
const client = db as never;

function row(id: string, employeeId: string, payments: unknown[] = []) {
    return {
        id,
        employeeId,
        loanNumber: 'KSB-' + id,
        status: 'ACTIVE',
        repaymentType: 'INSTALLMENT',
        date: utc('2026-11-06'),
        installmentAmount: dec(100000),
        remainingBalance: dec(500000),
        payments,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    db.employeeLoan.findMany.mockResolvedValue([]);
    db.employeeLoan.count.mockResolvedValue(0);
});

describe('loadWeeklyLoans', () => {
    it('memuat kasbon semua karyawan dalam satu query dan mengelompokkannya', async () => {
        db.employeeLoan.findMany.mockResolvedValue([
            row('a', 'emp-1', [
                {
                    amount: dec(100000),
                    date: utc('2026-12-19'),
                    payrollWeekStart: utc('2026-12-14'),
                },
            ]),
            row('b', 'emp-2'),
            row('c', 'emp-1'),
        ]);

        const loans = await loadWeeklyLoans(client, ['emp-1', 'emp-2'], WEEK);

        expect(db.employeeLoan.findMany).toHaveBeenCalledTimes(1);
        expect(loans.get('emp-1')?.map((l) => [l.loanId, l.deducted])).toEqual([
            ['a', 100000],
            ['c', 0],
        ]);
        expect(loans.get('emp-2')).toEqual([
            expect.objectContaining({
                loanId: 'b',
                installmentAmount: 100000,
                remainingBalance: 500000,
            }),
        ]);
    });

    it('memuat kasbon yang baru lunas setelah minggu itu agar saldo slip lama tetap ada', async () => {
        const paidAt = new Date('2026-12-20T17:00:00.000Z'); // Senin 00.00 WIB
        db.employeeLoan.findMany.mockResolvedValue([
            {
                ...row('a', 'emp-1', [
                    { amount: dec(100000), date: paidAt, payrollWeekStart: null },
                ]),
                status: 'PAID_OFF',
                remainingBalance: dec(0),
            },
        ]);
        const loans = await loadWeeklyLoans(client, ['emp-1'], WEEK);

        expect(db.employeeLoan.findMany.mock.calls[0][0].where).toEqual({
            employeeId: { in: ['emp-1'] },
            date: { lte: WEEK.weekEnd },
            OR: [
                { status: 'ACTIVE' },
                {
                    payments: {
                        some: {
                            payrollWeekStart: {
                                gte: WEEK.weekStart,
                                lte: WEEK.weekEnd,
                            },
                        },
                    },
                },
                {
                    status: 'PAID_OFF',
                    payments: {
                        some: {
                            OR: [
                                { payrollWeekStart: { gt: WEEK.weekEnd } },
                                {
                                    payrollWeekStart: null,
                                    date: { gt: new Date(paidAt.getTime() - 1) },
                                },
                            ],
                        },
                    },
                },
            ],
        });
        expect(loans.get('emp-1')).toEqual([
            expect.objectContaining({
                deducted: 0,
                paidElsewhere: 0,
                suggested: 0,
                balanceAfterWeek: 100000,
            }),
        ]);
    });

    it('tidak menjalankan query tanpa karyawan', async () => {
        expect((await loadWeeklyLoans(client, [], WEEK)).size).toBe(0);
        expect(db.employeeLoan.findMany).not.toHaveBeenCalled();
    });
});

describe('countActiveLoansOfInactiveEmployees', () => {
    it('menghitung kasbon aktif karyawan harian/borongan yang tidak tampil di rekap', async () => {
        db.employeeLoan.count.mockResolvedValue(1);

        expect(await countActiveLoansOfInactiveEmployees(client)).toBe(1);
        expect(db.employeeLoan.count).toHaveBeenCalledWith({
            where: {
                status: 'ACTIVE',
                employee: {
                    status: { not: 'ACTIVE' },
                    payType: { in: ['DAILY', 'PIECE'] },
                },
            },
        });
    });
});
