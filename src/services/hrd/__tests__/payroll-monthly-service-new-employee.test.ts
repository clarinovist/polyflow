import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/config/logger';
import { PayrollMonthlyService } from '../payroll-monthly-service';

// Juni 2026: 1 Juni = Senin; Minggu = 7, 14, 21, 28 → 26 hari Senin–Sabtu.
const june = (d: number) => new Date(Date.UTC(2026, 5, d));
const JUNE = { year: 2026, month: 6 };

function dec(n: number) {
    return { toNumber: () => n, valueOf: () => n, toString: () => String(n) } as any;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-05T03:00:00.000Z'));
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const emp = (id: string, joinDate: Date | null) => ({
    id,
    name: `Karyawan ${id}`,
    monthlySalary: dec(2_600_000),
    joinDate,
    bpjsParticipant: false,
    bpjsEmployeeDeduction: null,
    allowances: [{ name: 'Transport', amount: dec(200_000) }],
    loans: [],
});

function makeDb(settingValue: string | null) {
    const tx = {
        appSetting: {
            findUnique: vi
                .fn()
                .mockResolvedValue(
                    settingValue === null ? null : { value: settingValue },
                ),
        },
        payrollPeriod: {
            upsert: vi.fn().mockResolvedValue({ id: 'period-1', status: 'OPEN' }),
        },
        employee: { findMany: vi.fn() },
        payslip: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({ id: 'ps' }),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findUnique: vi.fn(),
            update: vi.fn().mockImplementation(async ({ data }: any) => data),
        },
        attendanceRecord: { findMany: vi.fn().mockResolvedValue([]) },
        leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const db = {
        ...tx,
        $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
            fn(tx),
        ),
    };
    return { tx, db };
}

const createdData = (tx: ReturnType<typeof makeDb>['tx']) =>
    tx.payslip.create.mock.calls.map((c: any) => c[0].data);

describe('generateDrafts — karyawan baru', () => {
    // joinDate 15 Juni: 1-6 dan 8-13 = 12 hari; 2.600.000 / 26 x 12 = 1.200.000
    it('deducts days before joinDate by default (no setting row), allowances stay full', async () => {
        const { db, tx } = makeDb(null);
        tx.employee.findMany.mockResolvedValue([emp('e1', june(15))]);

        await PayrollMonthlyService.generateDrafts(db as any, JUNE);

        expect(createdData(tx)[0]).toMatchObject({
            prorationDeduction: 1_200_000,
            allowanceTotal: 200_000,
            netPay: 1_600_000,
        });
    });

    it('does not deduct them when the setting is off', async () => {
        const { db, tx } = makeDb('false');
        tx.employee.findMany.mockResolvedValue([emp('e1', june(15))]);

        await PayrollMonthlyService.generateDrafts(db as any, JUNE);

        expect(createdData(tx)[0].prorationDeduction).toBe(0);
    });

    it('falls back to active and warns when the stored value is broken', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
        const { db, tx } = makeDb('yes please');
        tx.employee.findMany.mockResolvedValue([emp('e1', june(15))]);

        await PayrollMonthlyService.generateDrafts(db as any, JUNE);

        expect(createdData(tx)[0].prorationDeduction).toBe(1_200_000);
        expect(warn).toHaveBeenCalled();
    });

    it('reads the setting once per transaction, not per employee', async () => {
        const { db, tx } = makeDb('true');
        tx.employee.findMany.mockResolvedValue([
            emp('e1', june(15)),
            emp('e2', june(2)),
            emp('e3', null),
        ]);

        await PayrollMonthlyService.generateDrafts(db as any, JUNE);

        expect(tx.appSetting.findUnique).toHaveBeenCalledTimes(1);
        expect(createdData(tx).map((d) => d.prorationDeduction)).toEqual([
            1_200_000, 100_000, 0,
        ]);
    });

    it.each(['true', 'false'])(
        'creates no slip for an employee joining after the period (setting %s)',
        async (value) => {
            const { db, tx } = makeDb(value);
            tx.employee.findMany.mockResolvedValue([
                emp('later', new Date(Date.UTC(2026, 6, 1))),
                // 30 Juni 17:00 UTC = 1 Juli 00:00 WIB
                emp('wib', new Date('2026-06-30T17:00:00.000Z')),
                emp('last-day', june(30)),
            ]);

            const result = await PayrollMonthlyService.generateDrafts(
                db as any,
                JUNE,
            );

            expect(result).toMatchObject({ created: 1, skipped: 2 });
            expect(createdData(tx).map((d) => d.employeeId)).toEqual([
                'last-day',
            ]);
            expect(
                tx.attendanceRecord.findMany.mock.calls[0][0].where.employeeId,
            ).toEqual({ in: ['last-day'] });
        },
    );
});

const slip = (joinDate: Date | null) => ({
    id: 'ps1',
    employeeId: 'e1',
    status: 'DRAFT',
    baseSalary: dec(2_600_000),
    allowanceTotal: dec(200_000),
    thrAmount: dec(0),
    prorationDeduction: dec(0),
    bpjsDeduction: dec(0),
    loanDeduction: dec(0),
    otherDeductions: dec(0),
    payrollPeriod: { year: 2026, month: 6 },
    employee: { id: 'e1', name: 'Karyawan e1', code: 'EMP-1', joinDate },
});

describe('recompute dan dasar absensi — karyawan baru', () => {
    it.each([
        ['true', 1_200_000, true],
        ['false', 0, false],
    ])(
        'recompute with setting %s deducts %d and reports it in the facts',
        async (value, expected, isDeducted) => {
            const { db, tx } = makeDb(value);
            tx.payslip.findUnique.mockResolvedValue(slip(june(15)));
            const onCommit = vi.fn().mockResolvedValue(undefined);

            await PayrollMonthlyService.recomputeDraftProration(
                db as any,
                'ps1',
                { onCommit },
            );

            expect(tx.payslip.update.mock.calls[0][0].data.prorationDeduction).toBe(
                expected,
            );
            expect(onCommit.mock.calls[0][1]).toMatchObject({
                beforeJoinDays: 12,
                isBeforeJoinDeducted: isDeducted,
                prorationDeduction: expected,
            });
            expect(tx.appSetting.findUnique).toHaveBeenCalledTimes(1);
        },
    );

    it.each([
        ['true', true],
        ['false', false],
    ])(
        'attendance basis with setting %s returns beforeJoinDays and the flag',
        async (value, isDeducted) => {
            const { db, tx } = makeDb(value);
            tx.payslip.findUnique.mockResolvedValue(slip(june(15)));

            const result = await PayrollMonthlyService.getAttendanceBasis(
                db as any,
                'ps1',
            );

            expect(result).toMatchObject({
                beforeJoinDays: 12,
                isBeforeJoinDeducted: isDeducted,
            });
        },
    );
});
