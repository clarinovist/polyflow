/**
 * Hitung ulang upah borongan yang sudah tercatat memakai tarif yang berlaku
 * sekarang: pratinjau (hanya membaca) lalu terapkan. Keduanya memakai perencana
 * yang sama dengan recompute harian. Otorisasi dilakukan pemanggil (server
 * action); audit ditulis di transaksi yang sama.
 */

import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { parseRosterDate } from './attendance-roster-service';
import {
    lockPieceDays,
    planPieceDay,
    sumMoney,
    writePieceRowChanges,
    type PieceDayPlan,
    type PieceRowChange,
} from './piece-day-recompute';
import { wibDateStringFrom } from './shift-window';

export const PIECE_RECALCULATION_ACTION = 'PIECE_EARNINGS_RECALCULATED';
export const MAX_RECALCULATION_DAYS = 31;
const RECALCULATION_TX_TIMEOUT_MS = 60_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WIB_MIDNIGHT_SUFFIX = 'T00:00:00+07:00';
const STALE_PREVIEW_MESSAGE =
    'Data berubah sejak dampak dihitung, tidak ada yang disimpan. Lihat pratinjau lagi.';
const INVALID_INPUT_MESSAGE = 'Isian hitung ulang tidak valid';

export interface PieceRecalculationRow {
    employeeId: string;
    employeeName: string;
    employeeCode: string;
    /** YYYY-MM-DD (WIB). */
    date: string;
    kg: number;
    before: number;
    after: number;
}

export interface PieceRecalculationSummary {
    /** Jumlah operator-hari yang berubah. */
    changedCount: number;
    totalBefore: number;
    totalAfter: number;
}

export interface PieceRecalculationPreview {
    from: string;
    to: string;
    rows: PieceRecalculationRow[];
    totalBefore: number;
    totalAfter: number;
    /** Operator-hari yang diperiksa. */
    checkedCount: number;
    /** Catatan produksi tersegel yang tidak disentuh. */
    frozenCount: number;
}

interface DateRange {
    from: string;
    to: string;
}

interface PieceDayTarget {
    operatorId: string;
    dateKey: string;
    employeeName: string;
    employeeCode: string;
    startTime: Date;
}

interface PieceWorkScope {
    targets: PieceDayTarget[];
    /** SPK dari seluruh catatan di rentang, urut id. */
    orderIds: string[];
}

interface PlannedDay {
    target: PieceDayTarget;
    plan: PieceDayPlan;
}

interface Recalculation extends PieceRecalculationSummary {
    rows: PieceRecalculationRow[];
    changes: PieceRowChange[];
    checkedCount: number;
    frozenCount: number;
}

const dateSchema = z
    .string({ error: 'Tanggal wajib diisi' })
    .refine((value) => parseRosterDate(value) !== null, 'Tanggal tidak valid');

const rangeShape = { from: dateSchema, to: dateSchema };

const moneySchema = z.number({ error: INVALID_INPUT_MESSAGE });

function checkRange({ from, to }: DateRange, context: z.RefinementCtx): void {
    const days = (Date.parse(to) - Date.parse(from)) / MS_PER_DAY + 1;
    const message =
        to < from
            ? 'Tanggal sampai tidak boleh sebelum tanggal dari'
            : days > MAX_RECALCULATION_DAYS
              ? `Hitung ulang maksimal ${MAX_RECALCULATION_DAYS} hari`
              : null;
    if (message) context.addIssue({ code: 'custom', message });
}

const rangeSchema = z
    .object(rangeShape, { error: INVALID_INPUT_MESSAGE })
    .superRefine(checkRange);

const applySchema = z
    .object(
        {
            ...rangeShape,
            expected: z.object(
                {
                    changedCount: z
                        .number({ error: INVALID_INPUT_MESSAGE })
                        .int(INVALID_INPUT_MESSAGE)
                        .min(0, INVALID_INPUT_MESSAGE),
                    totalBefore: moneySchema,
                    totalAfter: moneySchema,
                },
                { error: INVALID_INPUT_MESSAGE },
            ),
        },
        { error: INVALID_INPUT_MESSAGE },
    )
    .superRefine(checkRange);

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
    const parsed = schema.safeParse(input);
    if (parsed.success) return parsed.data;
    throw new ValidationError(
        parsed.error.issues[0]?.message ?? INVALID_INPUT_MESSAGE,
    );
}

function targetKey(target: PieceDayTarget): string {
    return `${target.dateKey}:${target.operatorId}`;
}

function compareTargets(a: PieceDayTarget, b: PieceDayTarget): number {
    return (
        a.dateKey.localeCompare(b.dateKey) ||
        a.employeeName.localeCompare(b.employeeName) ||
        a.operatorId.localeCompare(b.operatorId)
    );
}

/** Operator-hari borongan dan SPK-nya (catatan belum dibatalkan) di rentang. */
async function findPieceWork(
    db: Prisma.TransactionClient,
    { from, to }: DateRange,
): Promise<PieceWorkScope> {
    const start = Date.parse(`${from}${WIB_MIDNIGHT_SUFFIX}`);
    const end = Date.parse(`${to}${WIB_MIDNIGHT_SUFFIX}`);
    const executions = await db.productionExecution.findMany({
        where: {
            status: { not: 'VOIDED' },
            startTime: {
                gte: new Date(start - MS_PER_DAY),
                lt: new Date(end + 2 * MS_PER_DAY),
            },
            operator: { payType: 'PIECE' },
        },
        select: {
            operatorId: true,
            productionOrderId: true,
            startTime: true,
            operator: { select: { name: true, code: true } },
        },
    });
    const work = executions.flatMap((execution) => {
        const { operatorId, operator, startTime } = execution;
        const dateKey = wibDateStringFrom(startTime);
        if (!operatorId || !operator || dateKey < from || dateKey > to) {
            return [];
        }
        return [
            {
                operatorId,
                dateKey,
                startTime,
                employeeName: operator.name,
                employeeCode: operator.code,
                orderId: execution.productionOrderId,
            },
        ];
    });
    const distinct = new Map(
        work.map(({ orderId: _orderId, ...target }) => [
            targetKey(target),
            target,
        ]),
    );
    return {
        targets: [...distinct.values()].sort(compareTargets),
        orderIds: [...new Set(work.map((item) => item.orderId))].sort(),
    };
}

function toRow({ target, plan }: PlannedDay): PieceRecalculationRow {
    return {
        employeeId: target.operatorId,
        employeeName: target.employeeName,
        employeeCode: target.employeeCode,
        date: target.dateKey,
        kg: plan.dayKg,
        before: plan.earningsBefore,
        after: plan.earningsAfter,
    };
}

/** Kueri berurutan: dipakai juga di dalam transaksi. */
async function computeRecalculation(
    db: Prisma.TransactionClient,
    targets: readonly PieceDayTarget[],
): Promise<Recalculation> {
    const planned: PlannedDay[] = [];
    for (const target of targets) {
        const plan = await planPieceDay(db, target.operatorId, target.dateKey);
        if (plan) planned.push({ target, plan });
    }
    const changed = planned.filter(({ plan }) => plan.changes.length > 0);
    const rows = changed.map(toRow);
    return {
        rows,
        changes: changed.flatMap(({ plan }) => plan.changes),
        changedCount: rows.length,
        totalBefore: sumMoney(rows.map((row) => row.before)),
        totalAfter: sumMoney(rows.map((row) => row.after)),
        checkedCount: planned.length,
        frozenCount: planned.reduce(
            (sum, { plan }) => sum + plan.frozenCount,
            0,
        ),
    };
}

export async function previewPieceRecalculation(
    db: PrismaClient,
    input: unknown,
): Promise<PieceRecalculationPreview> {
    const range = parseInput(rangeSchema, input);
    const { targets } = await findPieceWork(db, range);
    const result = await computeRecalculation(db, targets);
    return {
        from: range.from,
        to: range.to,
        rows: result.rows,
        totalBefore: result.totalBefore,
        totalAfter: result.totalAfter,
        checkedCount: result.checkedCount,
        frozenCount: result.frozenCount,
    };
}

/** Segel biaya juga mengunci SPK, jadi segel tidak bisa terbit di tengah penulisan. */
async function lockOrders(
    tx: Prisma.TransactionClient,
    orderIds: readonly string[],
): Promise<void> {
    if (orderIds.length === 0) return;
    await tx.$queryRaw`SELECT id FROM "ProductionOrder" WHERE id IN (${Prisma.join([...orderIds])}) ORDER BY id FOR UPDATE`;
}

/**
 * Kunci SPK lalu semua operator-hari (urutan yang sama dengan pencatatan
 * produksi) sebelum membaca isinya, lalu cari ulang: operator-hari atau SPK yang
 * baru muncul tidak terkunci, jadi pratinjau dianggap basi.
 */
async function lockRecalculationDays(
    tx: Prisma.TransactionClient,
    range: DateRange,
): Promise<PieceDayTarget[]> {
    const found = await findPieceWork(tx, range);
    await lockOrders(tx, found.orderIds);
    await lockPieceDays(tx, found.targets);
    const current = await findPieceWork(tx, range);
    const lockedDays = new Set(found.targets.map(targetKey));
    const lockedOrders = new Set(found.orderIds);
    const isFullyLocked =
        current.targets.every((target) => lockedDays.has(targetKey(target))) &&
        current.orderIds.every((id) => lockedOrders.has(id));
    if (!isFullyLocked) throw new BusinessRuleError(STALE_PREVIEW_MESSAGE);
    return current.targets;
}

function assertMatchesPreview(
    actual: PieceRecalculationSummary,
    expected: PieceRecalculationSummary,
): void {
    const cents = (value: number) => Math.round(value * 100);
    const isSame =
        actual.changedCount === expected.changedCount &&
        cents(actual.totalBefore) === cents(expected.totalBefore) &&
        cents(actual.totalAfter) === cents(expected.totalAfter);
    if (!isSame) throw new BusinessRuleError(STALE_PREVIEW_MESSAGE);
}

function toAuditEntry({ id, before, after }: PieceRowChange) {
    return {
        id,
        earnings: { from: before.pieceEarnings, to: after.pieceEarnings },
        ratePerKg: {
            from: before.pieceRateSnapshot,
            to: after.pieceRateSnapshot,
        },
        machineType: {
            from: before.pieceMachineType,
            to: after.pieceMachineType,
        },
    };
}

async function writeRecalculation(
    tx: Prisma.TransactionClient,
    range: DateRange,
    result: Recalculation,
    userId: string,
): Promise<void> {
    await writePieceRowChanges(tx, result.changes);
    await logActivity({
        userId,
        action: PIECE_RECALCULATION_ACTION,
        entityType: 'PieceRecalculation',
        entityId: `${range.from}_${range.to}`,
        // Tanpa nominal: details terbaca peran lain lewat timeline audit umum.
        details: `Hitung ulang upah borongan ${range.from} s.d. ${range.to}: ${result.changedCount} operator-hari`,
        changes: {
            from: range.from,
            to: range.to,
            totals: { from: result.totalBefore, to: result.totalAfter },
            executions: result.changes.map(toAuditEntry),
        },
        tx,
    });
}

/** Tanpa perubahan: tidak menulis dan tidak membuat log. */
export async function applyPieceRecalculation(
    db: PrismaClient,
    input: unknown,
    userId: string,
): Promise<PieceRecalculationSummary> {
    const { expected, from, to } = parseInput(applySchema, input);
    const range = { from, to };
    return db.$transaction(
        async (tx) => {
            const targets = await lockRecalculationDays(tx, range);
            const result = await computeRecalculation(tx, targets);
            assertMatchesPreview(result, expected);
            if (result.changes.length > 0) {
                await writeRecalculation(tx, range, result, userId);
            }
            return {
                changedCount: result.changedCount,
                totalBefore: result.totalBefore,
                totalAfter: result.totalAfter,
            };
        },
        { timeout: RECALCULATION_TX_TIMEOUT_MS },
    );
}
