import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { tenantContext } from '@/lib/core/prisma';
import {
    returnTestClient,
    verifyReturnTestDatabase,
} from '../../finance/__tests__/return-credit-postgres-fixture';
import { loadWeeklyLoans } from '../weekly-loan-deduction-reader';
import {
    WEEKLY_LOAN_DEDUCTION_AUDIT_ACTION,
    saveWeeklyLoanDeductions,
} from '../weekly-loan-deduction-writer';

const connection = process.env.RETURN_CREDIT_TEST_DATABASE_URL;
const db = connection ? returnTestClient(connection) : null;

const ACTOR = 'weekly-loan-actor';
const EMPLOYEE = 'weekly-loan-employee';
const LOAN = 'weekly-loan';
const PRINCIPAL = 500_000;
/** Sabtu 19 Des 2026, 10:00 WIB. Aturan bawaan: minggu gajian Senin 14 – Minggu 20 Des. */
const PAYDAY = new Date('2026-12-19T03:00:00Z');
const THIS_WEEK = '2026-12-14';
const LAST_WEEK = '2026-12-07';

const save = (amount: number, previousAmount = 0, weekStart = THIS_WEEK) =>
    tenantContext.run(db!, () =>
        saveWeeklyLoanDeductions(
            db!,
            { weekStart, items: [{ loanId: LOAN, previousAmount, amount }] },
            ACTOR,
            PAYDAY,
        ),
    );

/** Membaca kasbon sambil memeriksa invariant: sisa = pokok − total pembayaran. */
async function readLoan() {
    const loan = await db!.employeeLoan.findUniqueOrThrow({
        where: { id: LOAN },
        include: { payments: true },
    });
    const paid = loan.payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const remaining = Number(loan.remainingBalance);
    expect(remaining).toBe(PRINCIPAL - paid);
    expect(remaining).toBeGreaterThanOrEqual(0);
    return { status: loan.status, remaining, payments: loan.payments };
}

const fulfilledCount = (results: PromiseSettledResult<unknown>[]) =>
    results.filter((r) => r.status === 'fulfilled').length;

describe.skipIf(!db)('weekly loan deduction PostgreSQL contracts', () => {
    beforeEach(async () => {
        await verifyReturnTestDatabase(db!);
        await db!
            .$executeRaw`TRUNCATE "Employee", "AuditLog", "AppSetting", "User" CASCADE`;
        await db!.user.create({
            data: {
                id: ACTOR,
                email: 'weekly-loan@example.invalid',
                password: 'synthetic-only',
                role: 'ADMIN',
            },
        });
        await db!.employee.create({
            data: {
                id: EMPLOYEE,
                name: 'Synthetic Employee',
                code: 'SYN-LOAN',
                role: 'OPERATOR',
                payType: 'DAILY',
            },
        });
        await db!.employeeLoan.create({
            data: {
                id: LOAN,
                loanNumber: 'KSB-SYNTHETIC',
                employeeId: EMPLOYEE,
                date: new Date('2026-11-06T00:00:00Z'),
                principalAmount: PRINCIPAL,
                remainingBalance: PRINCIPAL,
                repaymentType: 'INSTALLMENT',
                installmentAmount: 100_000,
            },
        });
    });
    afterAll(async () => {
        await db?.$disconnect();
    });

    it('records one payment when the same week is saved twice at once', async () => {
        await Promise.allSettled([save(100_000), save(100_000)]);

        const loan = await readLoan();
        expect(loan.payments).toHaveLength(1);
        expect(loan.remaining).toBe(400_000);
    });

    it('lets only one of two different amounts for the same week win', async () => {
        const results = await Promise.allSettled([save(100_000), save(70_000)]);

        expect(fulfilledCount(results)).toBe(1);
        expect((await readLoan()).payments).toHaveLength(1);
    });

    it('never overdraws the loan when two weeks are saved at once', async () => {
        const results = await Promise.allSettled([
            save(300_000),
            save(300_000, 0, LAST_WEEK),
        ]);

        expect(fulfilledCount(results)).toBe(1);
        expect((await readLoan()).remaining).toBe(200_000);
    });

    it('settles, reads back, and cancels a deduction with an audit trail', async () => {
        await save(PRINCIPAL);
        expect((await readLoan()).status).toBe('PAID_OFF');

        const week = {
            weekStart: new Date('2026-12-14T00:00:00.000Z'),
            weekEnd: new Date('2026-12-20T23:59:59.999Z'),
        };
        const loans = await loadWeeklyLoans(db!, [EMPLOYEE], week);
        expect(loans.get(EMPLOYEE)).toEqual([
            expect.objectContaining({
                deducted: PRINCIPAL,
                paidElsewhere: 0,
                balanceAfterWeek: 0,
            }),
        ]);

        await save(0, PRINCIPAL);
        expect(await readLoan()).toEqual({
            status: 'ACTIVE',
            remaining: PRINCIPAL,
            payments: [],
        });
        expect(
            await db!.auditLog.count({
                where: {
                    action: WEEKLY_LOAN_DEDUCTION_AUDIT_ACTION,
                    entityId: LOAN,
                },
            }),
        ).toBe(2);
    });
});
