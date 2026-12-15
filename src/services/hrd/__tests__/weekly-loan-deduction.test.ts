import { describe, expect, it } from 'vitest';
import {
    toWeeklyLoanLine,
    weeklyDeductionDate,
    type LoanPaymentInput,
    type WeeklyLoanInput,
} from '../weekly-loan-deduction';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
/** Minggu gajian Senin 14 – Minggu 20 Des 2026. */
const WEEK = {
    weekStart: utc('2026-12-14'),
    weekEnd: new Date('2026-12-20T23:59:59.999Z'),
};

function loan(overrides: Partial<WeeklyLoanInput> = {}): WeeklyLoanInput {
    return {
        id: 'loan-1',
        loanNumber: 'KSB-2026-0001',
        status: 'ACTIVE',
        repaymentType: 'INSTALLMENT',
        date: utc('2026-11-06'),
        installmentAmount: 100000,
        remainingBalance: 500000,
        payments: [],
        ...overrides,
    };
}

const fromPayroll = (weekStart: string, amount: number): LoanPaymentInput => ({
    amount,
    date: utc(weekStart),
    payrollWeekStart: utc(weekStart),
});
const manual = (date: string | Date, amount: number): LoanPaymentInput => ({
    amount,
    date: typeof date === 'string' ? utc(date) : date,
    payrollWeekStart: null,
});

describe('toWeeklyLoanLine', () => {
    it('kasbon yang belum disentuh minggu ini diusulkan sebesar cicilannya', () => {
        expect(toWeeklyLoanLine(loan(), WEEK)).toEqual({
            loanId: 'loan-1',
            loanNumber: 'KSB-2026-0001',
            status: 'ACTIVE',
            installmentAmount: 100000,
            deducted: 0,
            paidElsewhere: 0,
            suggested: 100000,
            remainingBalance: 500000,
            balanceAfterWeek: 500000,
        });
    });

    it('usulan terakhir hanya sebesar sisa kasbon', () => {
        expect(
            toWeeklyLoanLine(loan({ remainingBalance: 40000 }), WEEK).suggested,
        ).toBe(40000);
    });

    it('potongan yang sudah dicatat menghapus usulan supaya tidak dobel', () => {
        const line = toWeeklyLoanLine(
            loan({
                remainingBalance: 400000,
                payments: [fromPayroll('2026-12-14', 100000)],
            }),
            WEEK,
        );
        expect(line).toMatchObject({
            deducted: 100000,
            paidElsewhere: 0,
            suggested: 0,
            balanceAfterWeek: 400000,
        });
    });

    it('pembayaran manual di minggu yang sama juga menghapus usulan', () => {
        const line = toWeeklyLoanLine(
            loan({ payments: [manual('2026-12-19', 100000)] }),
            WEEK,
        );
        expect(line).toMatchObject({
            deducted: 0,
            paidElsewhere: 100000,
            suggested: 0,
        });
    });

    it('sisa di akhir minggu lampau tidak ikut turun oleh pembayaran sesudahnya', () => {
        const line = toWeeklyLoanLine(
            loan({
                remainingBalance: 150000,
                payments: [
                    fromPayroll('2026-12-14', 100000),
                    fromPayroll('2026-12-21', 100000),
                    manual('2026-12-28', 50000),
                ],
            }),
            WEEK,
        );
        expect(line.deducted).toBe(100000);
        expect(line.balanceAfterWeek).toBe(300000);
        expect(line.remainingBalance).toBe(150000);
    });

    it('kasbon yang lunas oleh potongan minggu ini tetap tercatat tanpa usulan', () => {
        const line = toWeeklyLoanLine(
            loan({
                status: 'PAID_OFF',
                remainingBalance: 0,
                payments: [fromPayroll('2026-12-14', 100000)],
            }),
            WEEK,
        );
        expect(line).toMatchObject({
            status: 'PAID_OFF',
            deducted: 100000,
            suggested: 0,
            balanceAfterWeek: 0,
        });
    });

    it('lunas bulan depan baru diusulkan penuh di bulan sesudah kasbon', () => {
        const nextMonth = loan({
            repaymentType: 'FULL_NEXT_MONTH',
            installmentAmount: null,
            remainingBalance: 300000,
        });
        expect(
            toWeeklyLoanLine({ ...nextMonth, date: utc('2026-12-02') }, WEEK)
                .suggested,
        ).toBe(0);
        expect(
            toWeeklyLoanLine({ ...nextMonth, date: utc('2026-11-30') }, WEEK)
                .suggested,
        ).toBe(300000);
    });

    it('potongan lama tetap terbaca sekali setelah hari awal minggu diganti', () => {
        // Minggu baru Sabtu 12 – Jumat 18; potongan dicatat saat minggu masih Senin–Minggu.
        const saturdayWeek = {
            weekStart: utc('2026-12-12'),
            weekEnd: new Date('2026-12-18T23:59:59.999Z'),
        };
        const payments: LoanPaymentInput[] = [
            {
                amount: 75000,
                date: utc('2026-12-13'),
                payrollWeekStart: utc('2026-12-07'),
            },
            fromPayroll('2026-12-14', 100000),
        ];
        expect(
            toWeeklyLoanLine(loan({ payments }), saturdayWeek),
        ).toMatchObject({ deducted: 100000, paidElsewhere: 0 });
    });

    it('pembayaran berjam dikelompokkan menurut tanggal WIB', () => {
        // Minggu 20 Des 18:00 UTC = Senin 21 Des 01:00 WIB: sudah minggu berikutnya.
        const line = toWeeklyLoanLine(
            loan({
                remainingBalance: 400000,
                payments: [manual(new Date('2026-12-20T18:00:00Z'), 100000)],
            }),
            WEEK,
        );
        expect(line.paidElsewhere).toBe(0);
        expect(line.balanceAfterWeek).toBe(500000);
    });
});

describe('weeklyDeductionDate', () => {
    it('memakai hari ini untuk minggu berjalan', () => {
        expect(weeklyDeductionDate(WEEK, utc('2026-12-19'))).toEqual(
            utc('2026-12-19'),
        );
    });

    it('memakai hari terakhir minggu itu untuk minggu lampau', () => {
        expect(weeklyDeductionDate(WEEK, utc('2027-01-05'))).toEqual(
            utc('2026-12-20'),
        );
    });
});
