import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { WEEKLY_PAYROLL_POLICY_KEY } from '../weekly-payroll-policy';
import { saveWeeklyLoanDeductions } from '../weekly-loan-deduction-writer';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
/** Sabtu 19 Des 2026, 10:00 WIB: minggu gajian berjalan Senin 14 – Minggu 20 Des. */
const PAYDAY = new Date('2026-12-19T03:00:00Z');
const THIS_WEEK = '2026-12-14';

interface FakeLoan {
    id: string;
    loanNumber: string;
    date: Date;
    status: string;
    principal: number;
    remainingBalance: number;
    employee: { name: string; code: string; payType: string };
}
interface FakePayment {
    id: string;
    loanId: string;
    payslipId: string | null;
    payrollWeekStart: Date | null;
    amount: number;
    date: Date;
    notes: string | null;
}
interface FakeState {
    loans: FakeLoan[];
    payments: FakePayment[];
}

let state: FakeState;
let weekStartDay: number;
let cutoffs: unknown[] = [];
let nextPaymentId: number;

const prismaError = (code: string) => Object.assign(new Error(code), { code });
const inRange = (date: Date | null, range: { gte: Date; lte: Date }) =>
    date !== null && date >= range.gte && date <= range.lte;

/** Saldo, status, dan unique index ditiru supaya yang diuji hasil akhirnya, bukan urutan panggilan. */
const tx = {
    employeeLoan: {
        findMany: vi.fn(async ({ where, select }) =>
            state.loans
                .filter((l) => where.id.in.includes(l.id))
                .map((l) => ({
                    ...l,
                    payments: state.payments.filter(
                        (p) =>
                            p.loanId === l.id &&
                            inRange(
                                p.payrollWeekStart,
                                select.payments.where.payrollWeekStart,
                            ),
                    ),
                })),
        ),
        findUnique: vi.fn(
            async ({ where }) =>
                state.loans.find((l) => l.id === where.id) ?? null,
        ),
        updateMany: vi.fn(async ({ where, data }) => {
            const matches = (l: FakeLoan) => {
                const { gte, lte, gt } = where.remainingBalance;
                return (
                    l.id === where.id &&
                    l.status === where.status &&
                    (gte === undefined || l.remainingBalance >= gte) &&
                    (lte === undefined || l.remainingBalance <= lte) &&
                    (gt === undefined || l.remainingBalance > gt)
                );
            };
            const count = state.loans.filter(matches).length;
            state.loans = state.loans.map((l) =>
                matches(l)
                    ? {
                          ...l,
                          status: data.status ?? l.status,
                          remainingBalance:
                              l.remainingBalance -
                              (data.remainingBalance?.decrement ?? 0),
                      }
                    : l,
            );
            return { count };
        }),
        update: vi.fn(async ({ where, data }) => {
            state.loans = state.loans.map((l) =>
                l.id === where.id
                    ? {
                          ...l,
                          remainingBalance:
                              l.remainingBalance +
                              data.remainingBalance.increment,
                      }
                    : l,
            );
        }),
    },
    employeeLoanPayment: {
        create: vi.fn(async ({ data }) => {
            const isTaken = state.payments.some(
                (p) =>
                    p.loanId === data.loanId &&
                    p.payrollWeekStart?.getTime() ===
                        data.payrollWeekStart?.getTime(),
            );
            if (isTaken) throw prismaError('P2002');
            const payment = { ...data, id: 'pay-' + nextPaymentId++ };
            state.payments = [...state.payments, payment];
            return payment;
        }),
        delete: vi.fn(async ({ where }) => {
            if (!state.payments.some((p) => p.id === where.id)) {
                throw prismaError('P2025');
            }
            state.payments = state.payments.filter((p) => p.id !== where.id);
        }),
    },
};
const db = {
    appSetting: {
        findMany: vi.fn(async () => [
            {
                key: WEEKLY_PAYROLL_POLICY_KEY,
                value: JSON.stringify({ weekStartDay, cutoffs }),
            },
        ]),
    },
    $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => {
        const before = { ...state };
        try {
            return await run(tx);
        } catch (error) {
            state = before;
            throw error;
        }
    }),
};

function loan(id: string, overrides: Partial<FakeLoan> = {}): FakeLoan {
    return {
        id,
        loanNumber: 'KSB-' + id,
        date: utc('2026-11-06'),
        status: 'ACTIVE',
        principal: 500000,
        remainingBalance: 500000,
        employee: { name: 'Karyawan ' + id, code: 'EMP-' + id, payType: 'DAILY' },
        ...overrides,
    };
}

function save(
    items: { loanId: string; previousAmount: number; amount: number }[],
    weekStart = THIS_WEEK,
    now = PAYDAY,
) {
    return saveWeeklyLoanDeductions(
        db as never,
        { weekStart, items },
        'user-1',
        now,
    );
}

const item = (loanId: string, amount: number, previousAmount = 0) => ({
    loanId,
    previousAmount,
    amount,
});
const loanById = (id: string) => state.loans.find((l) => l.id === id)!;
const paymentsOf = (id: string) =>
    state.payments.filter((p) => p.loanId === id);

/** Invariant uang: sisa = pokok − total pembayaran, dan tidak pernah negatif. */
function expectBalanced() {
    for (const l of state.loans) {
        const paid = paymentsOf(l.id).reduce((sum, p) => sum + p.amount, 0);
        expect(l.remainingBalance).toBe(l.principal - paid);
        expect(l.remainingBalance).toBeGreaterThanOrEqual(0);
    }
}

beforeEach(() => {
    vi.clearAllMocks();
    weekStartDay = 1;
    nextPaymentId = 1;
    state = { loans: [loan('a'), loan('b')], payments: [] };
});

describe('saveWeeklyLoanDeductions: mencatat', () => {
    it('mengurangi sisa kasbon dan mencatat pembayaran untuk minggu itu', async () => {
        const result = await save([item('a', 100000)]);

        expect(result).toEqual({ changed: 1 });
        expect(loanById('a').remainingBalance).toBe(400000);
        expect(paymentsOf('a')).toEqual([
            expect.objectContaining({
                amount: 100000,
                payslipId: null,
                payrollWeekStart: utc('2026-12-14'),
                date: utc('2026-12-19'),
                notes: 'Potongan gaji mingguan 14 Des 2026 – 20 Des 2026',
            }),
        ]);
        expectBalanced();
    });

    it('menulis audit per kasbon di transaksi yang sama', async () => {
        await save([item('a', 100000), item('b', 0)]);

        expect(logActivity).toHaveBeenCalledTimes(1);
        expect(vi.mocked(logActivity).mock.calls[0][0]).toMatchObject({
            userId: 'user-1',
            action: 'WEEKLY_LOAN_DEDUCTION_SAVED',
            entityType: 'EmployeeLoan',
            entityId: 'a',
            changes: { weekStart: '2026-12-14', before: 0, after: 100000 },
            tx,
        });
    });

    it('menandai lunas saat potongan menghabiskan sisa kasbon', async () => {
        state = {
            loans: [loan('a', { principal: 100000, remainingBalance: 100000 })],
            payments: [],
        };
        await save([item('a', 100000)]);

        expect(loanById('a')).toMatchObject({
            status: 'PAID_OFF',
            remainingBalance: 0,
        });
        expectBalanced();
    });

    it('minggu lampau boleh dicatat, tanggalnya hari terakhir minggu itu', async () => {
        await save([item('a', 100000)], '2026-11-16');

        expect(paymentsOf('a')[0]).toMatchObject({
            payrollWeekStart: utc('2026-11-16'),
            date: utc('2026-11-22'),
        });
    });

    it('memakai tanggal WIB untuk menentukan minggu sudah mulai', async () => {
        // Senin 14 Des 01:00 WIB = Minggu 13 Des 18:00 UTC.
        await save(
            [item('a', 100000)],
            THIS_WEEK,
            new Date('2026-12-13T18:00:00Z'),
        );
        expect(paymentsOf('a')[0].date).toEqual(utc('2026-12-14'));
    });
});

describe('saveWeeklyLoanDeductions: mengubah dan membatalkan', () => {
    beforeEach(async () => {
        await save([item('a', 100000)]);
        vi.mocked(logActivity).mockClear();
    });

    it('klik ganda dengan nilai yang sama tidak memotong dua kali', async () => {
        const result = await save([item('a', 100000)]);

        expect(result).toEqual({ changed: 0 });
        expect(paymentsOf('a')).toHaveLength(1);
        expect(logActivity).not.toHaveBeenCalled();
        expectBalanced();
    });

    it('mengganti jumlah menggantikan potongan lama, bukan menambah', async () => {
        await save([item('a', 50000, 100000)]);

        expect(paymentsOf('a').map((p) => p.amount)).toEqual([50000]);
        expect(loanById('a').remainingBalance).toBe(450000);
        expectBalanced();
    });

    it('mengosongkan potongan mengembalikan sisa kasbon', async () => {
        await save([item('a', 0, 100000)]);

        expect(paymentsOf('a')).toEqual([]);
        expect(loanById('a').remainingBalance).toBe(500000);
        expectBalanced();
    });

    it('membatalkan potongan pelunas mengaktifkan kasbon lagi', async () => {
        await save([item('a', 500000, 100000)]);
        expect(loanById('a').status).toBe('PAID_OFF');

        await save([item('a', 0, 500000)]);

        expect(loanById('a')).toMatchObject({
            status: 'ACTIVE',
            remainingBalance: 500000,
        });
        expectBalanced();
    });

    it('menolak bila potongannya sudah diubah orang lain', async () => {
        await expect(save([item('a', 70000, 0)])).rejects.toThrow(
            /KSB-a.*sudah diubah.*[Mm]uat ulang/,
        );
        expect(paymentsOf('a').map((p) => p.amount)).toEqual([100000]);
    });

    it('kasbon macet hanya bisa dikosongkan potongannya', async () => {
        state = {
            ...state,
            loans: state.loans.map((l) => ({ ...l, status: 'DEFAULTED' })),
        };
        await expect(save([item('a', 50000, 100000)])).rejects.toThrow(
            /KSB-a.*macet/,
        );
        expectBalanced();

        await save([item('a', 0, 100000)]);
        expect(loanById('a')).toMatchObject({
            status: 'DEFAULTED',
            remainingBalance: 500000,
        });
    });

    it('dua potongan lama yang jatuh di satu minggu baru digantikan satu', async () => {
        await save([item('a', 80000)], '2026-12-07');
        // Hari awal minggu diganti ke Sabtu, lalu minggu Sabtu 12 Des dicatat dan aturan dikembalikan.
        state = {
            loans: state.loans,
            payments: state.payments.map((p) =>
                p.amount === 80000
                    ? { ...p, payrollWeekStart: utc('2026-12-18') }
                    : p,
            ),
        };

        await save([item('a', 90000, 180000)]);

        expect(paymentsOf('a').map((p) => p.amount)).toEqual([90000]);
        expectBalanced();
    });
});

describe('saveWeeklyLoanDeductions: penolakan', () => {
    const untouched = () => {
        expect(state.payments).toEqual([]);
        expectBalanced();
        expect(logActivity).not.toHaveBeenCalled();
    };

    it('satu baris melebihi sisa kasbon membatalkan semua baris', async () => {
        await expect(
            save([item('a', 100000), item('b', 600000)]),
        ).rejects.toThrow(/KSB-b.*melebihi sisa/);
        expect(state.payments).toEqual([]);
        expectBalanced();
    });

    it('minggu yang belum mulai', async () => {
        await expect(save([item('a', 100000)], '2026-12-21')).rejects.toThrow(
            /belum dimulai/,
        );
        untouched();
    });

    it('tanggal yang bukan awal minggu gajian tenant', async () => {
        weekStartDay = 6;
        await expect(save([item('a', 100000)])).rejects.toThrow(
            /minggu gajian.*[Mm]uat ulang/,
        );
        untouched();
    });

    it('karyawan bulanan, karena dipotong lewat slip bulanan', async () => {
        state = {
            loans: [
                loan('a', {
                    employee: { name: 'X', code: 'E', payType: 'MONTHLY' },
                }),
            ],
            payments: [],
        };
        await expect(save([item('a', 100000)])).rejects.toThrow(/bulanan/i);
        untouched();
    });

    it('kasbon yang baru dibuat setelah minggu itu', async () => {
        await expect(save([item('a', 100000)], '2026-10-26')).rejects.toThrow(
            /KSB-a.*setelah minggu/,
        );
        untouched();
    });

    it('kasbon yang tidak dikenal', async () => {
        await expect(
            save([item('a', 100000), item('tidak-ada', 1000)]),
        ).rejects.toBeInstanceOf(ValidationError);
        untouched();
    });

    it('tabrakan simpan bersamaan menjadi pesan yang bisa dimengerti', async () => {
        tx.employeeLoanPayment.create.mockRejectedValueOnce(
            prismaError('P2002'),
        );
        await expect(save([item('a', 100000)])).rejects.toThrow(
            /sudah diubah.*[Mm]uat ulang/,
        );
        untouched();
    });

    it('gangguan lain tidak disamarkan menjadi tabrakan', async () => {
        tx.employeeLoanPayment.create.mockRejectedValueOnce(
            new Error('koneksi putus'),
        );
        await expect(save([item('a', 100000)])).rejects.toThrow(
            'koneksi putus',
        );
    });

    it.each([
        ['jumlah negatif', { items: [item('a', -1)] }],
        ['lebih dari dua desimal', { items: [item('a', 0.001)] }],
        ['bukan angka', { items: [item('a', Number.NaN)] }],
        ['kasbon ganda', { items: [item('a', 1), item('a', 2)] }],
        ['daftar kosong', { items: [] }],
        ['tanggal rusak', { weekStart: '2026-13-40', items: [item('a', 1)] }],
    ])('masukan %s ditolak sebelum transaksi', async (_label, patch) => {
        await expect(
            saveWeeklyLoanDeductions(
                db as never,
                { weekStart: THIS_WEEK, ...patch },
                'user-1',
                PAYDAY,
            ),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('pesan penolakan memakai BusinessRuleError supaya sampai ke layar', async () => {
        await expect(
            save([item('a', 600000)]),
        ).rejects.toBeInstanceOf(BusinessRuleError);
    });
});

describe('cut off khusus', () => {
    const CUTOFF = {
        cutoffDate: '2026-12-17',
        minDaysPresent: null,
        nextMinDaysPresent: null,
        bpjs: 'THIS_PERIOD',
    };
    afterEach(() => {
        cutoffs = [];
    });

    it('keeps one deduction per period and accepts the new period start', async () => {
        state = { loans: [loan('a')], payments: [] };
        await save([item('a', 100000)]);
        cutoffs = [CUTOFF];

        // Periode 14–17 Des: potongan yang sudah tercatat tetap dikenali.
        await expect(save([item('a', 100000, 100000)])).resolves.toEqual({
            changed: 0,
        });
        // Periode berikutnya mulai 18 Des, sudah berjalan pada 19 Des.
        await save([item('a', 50000)], '2026-12-18');

        expect(paymentsOf('a').map((p) => p.amount)).toEqual([100000, 50000]);
        expectBalanced();
    });

    it('rejects the regular week start that is no longer a period start', async () => {
        state = { loans: [loan('a')], payments: [] };
        cutoffs = [CUTOFF];
        await expect(
            save([item('a', 50000)], '2026-12-21', new Date('2026-12-22T03:00:00Z')),
        ).rejects.toBeInstanceOf(BusinessRuleError);
    });
});
