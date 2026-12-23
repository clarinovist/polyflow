import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logActivity } from '@/lib/tools/audit';
import {
    applyPieceRecalculation,
    MAX_RECALCULATION_DAYS,
    previewPieceRecalculation,
} from '../piece-recalculation-service';
import {
    costPeriod,
    execution,
    fakePieceDb,
    RANGE,
    standardExecutions,
} from './piece-recalculation-fixtures';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

type Fake = ReturnType<typeof fakePieceDb>;

const preview = (fake: Fake, range: unknown = RANGE) =>
    previewPieceRecalculation(fake.db as never, range);
const apply = (fake: Fake, input: unknown) =>
    applyPieceRecalculation(fake.db as never, input, 'user-1');
const expectedOf = async (fake: Fake) => {
    const result = await preview(fake);
    return {
        changedCount: result.rows.length,
        totalBefore: result.totalBefore,
        totalAfter: result.totalAfter,
    };
};
const earningsOf = (fake: Fake) =>
    Object.fromEntries(
        fake.rows().map((r) => [r.id, Number(r.pieceEarnings ?? 0)]),
    );

beforeEach(() => vi.clearAllMocks());

describe('previewPieceRecalculation', () => {
    it('lists only the operator-days that change, with kg and money before and after', async () => {
        const fake = fakePieceDb(standardExecutions());

        const result = await preview(fake);

        expect(result.rows).toEqual([
            {
                employeeId: 'op-a',
                employeeName: 'Fiktif Satu',
                employeeCode: 'EMP-1',
                date: '2026-12-18',
                kg: 330,
                before: 135000,
                after: 165000,
            },
            {
                employeeId: 'op-b',
                employeeName: 'Fiktif Dua',
                employeeCode: 'EMP-2',
                date: '2026-12-19',
                kg: 350,
                before: 145000,
                after: 175000,
            },
        ]);
        expect(result).toMatchObject({
            ...RANGE,
            totalBefore: 280000,
            totalAfter: 340000,
            checkedCount: 3,
            frozenCount: 0,
        });
    });

    it('neither writes, locks, opens a transaction, nor logs', async () => {
        const fake = fakePieceDb(standardExecutions());

        await preview(fake);

        expect(fake.db.productionExecution.update).not.toHaveBeenCalled();
        expect(fake.db.$queryRaw).not.toHaveBeenCalled();
        expect(fake.db.$transaction).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('takes only WIB dates inside the range and skips voided rows', async () => {
        const fake = fakePieceDb([
            // 18 Des 00.30 WIB
            execution('first', 'op-a', '2026-12-17T17:30:00Z', 100),
            // 17 Des 23.30 WIB
            execution('before', 'op-b', '2026-12-17T16:30:00Z', 100),
            // 25 Des 00.30 WIB
            execution('after', 'op-c', '2026-12-24T17:30:00Z', 100),
            execution('void', 'op-c', '2026-12-20T02:00:00Z', 100, null, {
                status: 'VOIDED',
            }),
        ]);

        const result = await preview(fake);

        expect(result.checkedCount).toBe(1);
        expect(result.rows.map((r) => [r.employeeId, r.date])).toEqual([
            ['op-a', '2026-12-18'],
        ]);
    });

    it('counts sealed rows and keeps their earnings on both sides of the day', async () => {
        const fake = fakePieceDb(
            [
                execution('f1', 'op-a', '2026-12-18T02:00:00Z', 200, [400, 80000]),
                execution('o1', 'op-a', '2026-12-18T05:00:00Z', 130, [430, 55000]),
            ],
            { 'po-f1': costPeriod('po-f1', ['f1']) },
        );

        const result = await preview(fake);

        expect(result.frozenCount).toBe(1);
        expect(result.rows[0]).toMatchObject({
            kg: 330,
            before: 135000,
            after: 165000,
        });
    });

    it.each([
        ['bad format', { from: '18-12-2026', to: '2026-12-24' }],
        ['not a calendar date', { from: '2026-02-30', to: '2026-03-01' }],
        ['reversed', { from: '2026-12-24', to: '2026-12-18' }],
        ['longer than the limit', { from: '2026-12-01', to: '2027-01-01' }],
        ['missing', { from: '', to: '' }],
        ['not an object', null],
    ])('rejects a %s range before reading', async (_name, range) => {
        const fake = fakePieceDb(standardExecutions());

        await expect(preview(fake, range)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
        });
        expect(fake.db.productionExecution.findMany).not.toHaveBeenCalled();
    });

    it('accepts a range of exactly the maximum number of days', async () => {
        const fake = fakePieceDb([]);

        expect(MAX_RECALCULATION_DAYS).toBe(31);
        await expect(
            preview(fake, { from: '2026-12-01', to: '2026-12-31' }),
        ).resolves.toMatchObject({ rows: [], checkedCount: 0 });
    });
});

describe('applyPieceRecalculation', () => {
    it('writes exactly what the preview showed, only on rows that change', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);

        const result = await apply(fake, { ...RANGE, expected });

        expect(result).toEqual(expected);
        expect(
            fake.db.productionExecution.update.mock.calls.map(
                ([args]) => args.where.id,
            ),
        ).toEqual(['a1', 'b1', 'b2']);
        expect(earningsOf(fake)).toEqual({
            a1: 165000,
            b1: 100000,
            b2: 75000,
            c1: 111760,
            d1: 0,
        });
    });

    it('locks every operator-day, inside one transaction with a timeout, before writing', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);

        await apply(fake, { ...RANGE, expected });

        expect(fake.db.$transaction).toHaveBeenCalledTimes(1);
        expect(fake.db.$transaction.mock.calls[0][1]).toEqual({
            timeout: expect.any(Number),
        });
        // SPK dikunci lebih dulu, sama seperti pencatatan produksi dan segel biaya.
        const [[orderSql, orderIds], ...dayLocks] =
            fake.db.$queryRaw.mock.calls;
        expect(String((orderSql as string[]).join('?'))).toMatch(
            /"ProductionOrder".*ORDER BY id FOR UPDATE/,
        );
        expect((orderIds as { values: unknown[] }).values).toEqual([
            'po-a1',
            'po-b1',
            'po-b2',
            'po-c1',
        ]);
        expect(dayLocks.map((call) => call[1])).toEqual([
            'piece-day:op-a:2026-12-18',
            'piece-day:op-b:2026-12-19',
            'piece-day:op-c:2026-12-18',
        ]);
        expect(
            Math.max(...fake.db.$queryRaw.mock.invocationCallOrder),
        ).toBeLessThan(
            fake.db.productionExecution.update.mock.invocationCallOrder[0],
        );
    });

    it('logs the range and every changed execution in the same transaction', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);

        await apply(fake, { ...RANGE, expected });

        expect(logActivity).toHaveBeenCalledTimes(1);
        const entry = vi.mocked(logActivity).mock.calls[0][0];
        expect(entry).toMatchObject({
            userId: 'user-1',
            action: 'PIECE_EARNINGS_RECALCULATED',
            tx: fake.db,
        });
        // Rincian teks terbaca di timeline umum: jangan memuat nominal upah.
        expect(entry.details).not.toMatch(/280000|340000|->/);
        expect(entry.changes).toMatchObject({
            ...RANGE,
            totals: { from: 280000, to: 340000 },
        });
        expect(entry.changes?.executions).toHaveLength(3);
        expect((entry.changes?.executions as unknown[])[0]).toEqual({
            id: 'a1',
            earnings: { from: 135000, to: 165000 },
            ratePerKg: { from: 409.09, to: 500 },
            machineType: { from: 'EXTRUDER', to: 'EXTRUDER' },
        });
    });

    it('is idempotent: a second run finds nothing, writes nothing, logs nothing', async () => {
        const fake = fakePieceDb(standardExecutions());
        await apply(fake, { ...RANGE, expected: await expectedOf(fake) });
        vi.clearAllMocks();

        const again = await expectedOf(fake);
        await apply(fake, { ...RANGE, expected: again });

        expect(again).toEqual({ changedCount: 0, totalBefore: 0, totalAfter: 0 });
        expect(fake.db.productionExecution.update).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('rejects a stale summary without writing', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);
        fake.add(execution('late', 'op-c', '2026-12-18T08:00:00Z', 50));

        await expect(apply(fake, { ...RANGE, expected })).rejects.toThrow(
            /lihat pratinjau lagi/i,
        );
        expect(fake.db.productionExecution.update).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('rejects when an operator-day appears after the locks were taken', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);
        fake.db.$queryRaw.mockImplementationOnce(async () => {
            fake.add(execution('late', 'op-a', '2026-12-20T02:00:00Z', 50));
            return [];
        });

        await expect(apply(fake, { ...RANGE, expected })).rejects.toThrow(
            /lihat pratinjau lagi/i,
        );
        expect(fake.db.productionExecution.update).not.toHaveBeenCalled();
    });

    it('rejects when a locked day gains a row from an order that is not locked', async () => {
        const fake = fakePieceDb(standardExecutions());
        const expected = await expectedOf(fake);
        // Kg 0: ringkasan tetap sama, jadi hanya pemeriksaan SPK yang menangkapnya.
        fake.db.$queryRaw.mockImplementationOnce(async () => {
            fake.add(execution('late', 'op-a', '2026-12-18T08:00:00Z', 0));
            return [];
        });

        await expect(apply(fake, { ...RANGE, expected })).rejects.toThrow(
            /lihat pratinjau lagi/i,
        );
        expect(fake.db.productionExecution.update).not.toHaveBeenCalled();
    });

    it('takes no order lock when the range has no piece work', async () => {
        const fake = fakePieceDb([]);
        const expected = { changedCount: 0, totalBefore: 0, totalAfter: 0 };

        await expect(apply(fake, { ...RANGE, expected })).resolves.toEqual(
            expected,
        );
        expect(fake.db.$queryRaw).not.toHaveBeenCalled();
    });

    it('never writes a sealed row', async () => {
        const fake = fakePieceDb(standardExecutions(), {
            'po-b1': costPeriod('po-b1', ['b1']),
        });
        const expected = await expectedOf(fake);

        await apply(fake, { ...RANGE, expected });

        expect(earningsOf(fake).b1).toBe(82857.14);
        expect(earningsOf(fake).b2).toBe(92142.86);
    });

    it.each([
        ['no summary', RANGE],
        ['a broken summary', { ...RANGE, expected: { changedCount: -1 } }],
    ])('rejects %s without opening a transaction', async (_name, input) => {
        const fake = fakePieceDb(standardExecutions());

        await expect(apply(fake, input)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
        });
        expect(fake.db.$transaction).not.toHaveBeenCalled();
    });
});
