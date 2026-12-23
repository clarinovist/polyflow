import { MachineType, Prisma } from '@prisma/client';
import { readCostPeriod } from '@/services/accounting/production-cost-period';
import { sumQuantities } from '@/lib/utils/utils';
import {
    planGroupEarnings,
    type PieceLineEarnings,
    type PieceRateConfig,
} from './piece-rate-helpers';
import { wibDateStringFrom } from './shift-window';

/** Operator and the instant of the execution; the WIB day of that instant is the group key. */
export type PieceDayRef = { operatorId?: string | null; startTime: Date };

type PieceDay = { operatorId: string; dateKey: string };

type DayRow = {
    id: string;
    productionOrderId: string;
    quantityKg: number;
    pieceEarnings: Prisma.Decimal | null;
    pieceRateSnapshot: Prisma.Decimal | null;
    pieceMachineType: MachineType | null;
    machineType: MachineType;
};

type RowSnapshot = {
    pieceRateSnapshot: number | null;
    pieceEarnings: number | null;
    pieceMachineType: MachineType | null;
};

/** Satu baris eksekusi yang snapshot borongannya akan berubah. */
export type PieceRowChange = {
    id: string;
    before: RowSnapshot;
    after: RowSnapshot;
};

/** Hasil perencanaan satu operator-hari. */
export type PieceDayPlan = {
    /** Kg seluruh baris hari itu, termasuk yang tersegel. */
    dayKg: number;
    /** Upah seluruh baris hari itu (termasuk yang tersegel). */
    earningsBefore: number;
    earningsAfter: number;
    frozenCount: number;
    changes: PieceRowChange[];
};

type DbTx = Prisma.TransactionClient;

const EMPTY_SNAPSHOT: RowSnapshot = {
    pieceRateSnapshot: null,
    pieceEarnings: null,
    pieceMachineType: null,
};
const PIECE_DAY_LOCK_PREFIX = 'piece-day:';
const WIB_MIDNIGHT_SUFFIX = 'T00:00:00+07:00';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const AMOUNT_TOLERANCE = 1e-9;

function pieceDayLockKey(day: PieceDay): string {
    return `${PIECE_DAY_LOCK_PREFIX}${day.operatorId}:${day.dateKey}`;
}

/** Distinct operator-days in one fixed order, so every caller locks in the same sequence. */
function toPieceDays(refs: readonly PieceDayRef[]): PieceDay[] {
    const byKey = new Map<string, PieceDay>();
    for (const ref of refs) {
        if (!ref.operatorId) continue;
        const day = {
            operatorId: ref.operatorId,
            dateKey: wibDateStringFrom(ref.startTime),
        };
        byKey.set(pieceDayLockKey(day), day);
    }
    return [...byKey.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, day]) => day);
}

async function lockPieceDay(tx: DbTx, day: PieceDay): Promise<void> {
    const key = pieceDayLockKey(day);
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * Take the operator-day locks a write is about to touch. Call it inside the
 * transaction after the WO lock and before the first execution write: a
 * recompute updates rows of other work orders, so every lock must be held
 * before any row is written.
 */
export async function lockPieceDays(
    tx: DbTx,
    refs: readonly PieceDayRef[],
): Promise<void> {
    for (const day of toPieceDays(refs)) {
        await lockPieceDay(tx, day);
    }
}

/** Recompute each affected operator-day once, after the writes in the same transaction. */
export async function recomputePieceDays(
    tx: DbTx,
    refs: readonly PieceDayRef[],
): Promise<void> {
    for (const day of toPieceDays(refs)) {
        await recomputePieceGroup(tx, day.operatorId, day.dateKey);
    }
}

/**
 * Rewrite the piece snapshots of one operator on one WIB day, per machine type.
 * Operators not paid by the piece are skipped. Sealed (cost-period) rows keep
 * their values; their earnings are subtracted from the tiered total.
 */
export async function recomputePieceGroup(
    tx: DbTx,
    operatorId: string,
    dateKey: string,
): Promise<void> {
    await lockPieceDay(tx, { operatorId, dateKey });
    const plan = await planPieceDay(tx, operatorId, dateKey);
    if (plan) await writePieceRowChanges(tx, plan.changes);
}

/**
 * Rencana hitung ulang satu operator-hari, hanya membaca. Dipakai bersama oleh
 * recompute, pratinjau, dan terapkan. null bila operator bukan borongan atau
 * tidak punya baris pada hari itu.
 */
export async function planPieceDay(
    db: DbTx,
    operatorId: string,
    dateKey: string,
): Promise<PieceDayPlan | null> {
    const operator = await db.employee.findUnique({
        where: { id: operatorId },
        select: { payType: true },
    });
    if (operator?.payType !== 'PIECE') return null;

    const rows = await loadDayRows(db, operatorId, dateKey);
    if (rows.length === 0) return null;
    const frozenIds = await loadFrozenExecutionIds(db, rows);
    const configs = await loadRateConfigs(db, rows);
    const targets = planDayRows(rows, frozenIds, configs);
    return summarizeDayPlan(rows, frozenIds, targets);
}

/** Jumlah rupiah tanpa selisih float (dihitung dalam sen). */
export function sumMoney(values: readonly number[]): number {
    const cents = values.reduce(
        (sum, value) => sum + Math.round(value * 100),
        0,
    );
    return cents / 100;
}

function toSnapshot(row: DayRow): RowSnapshot {
    return {
        pieceRateSnapshot: toOptionalNumber(row.pieceRateSnapshot),
        pieceEarnings: toOptionalNumber(row.pieceEarnings),
        pieceMachineType: row.pieceMachineType,
    };
}

function summarizeDayPlan(
    rows: readonly DayRow[],
    frozenIds: ReadonlySet<string>,
    targets: ReadonlyMap<string, RowSnapshot>,
): PieceDayPlan {
    const changes = rows.flatMap((row) => {
        const after = targets.get(row.id);
        if (!after || isSameSnapshot(row, after)) return [];
        return [{ id: row.id, before: toSnapshot(row), after }];
    });
    return {
        dayKg: sumQuantities(rows.map((row) => row.quantityKg)),
        earningsBefore: sumMoney(
            rows.map((row) => toSnapshot(row).pieceEarnings ?? 0),
        ),
        earningsAfter: sumMoney(
            rows.map(
                (row) =>
                    (targets.get(row.id) ?? toSnapshot(row)).pieceEarnings ?? 0,
            ),
        ),
        frozenCount: rows.filter((row) => frozenIds.has(row.id)).length,
        changes,
    };
}

async function loadDayRows(
    tx: DbTx,
    operatorId: string,
    dateKey: string,
): Promise<DayRow[]> {
    const dayStart = new Date(`${dateKey}${WIB_MIDNIGHT_SUFFIX}`).getTime();
    const executions = await tx.productionExecution.findMany({
        where: {
            operatorId,
            status: { not: 'VOIDED' },
            startTime: {
                gte: new Date(dayStart - MS_PER_DAY),
                lt: new Date(dayStart + 2 * MS_PER_DAY),
            },
        },
        select: {
            id: true,
            productionOrderId: true,
            startTime: true,
            quantityProduced: true,
            pieceRateSnapshot: true,
            pieceEarnings: true,
            pieceMachineType: true,
            machine: { select: { type: true } },
        },
        orderBy: { id: 'asc' },
    });
    return executions.flatMap((execution) => {
        const machine = execution.machine;
        if (!machine || wibDateStringFrom(execution.startTime) !== dateKey) {
            return [];
        }
        return [
            {
                id: execution.id,
                productionOrderId: execution.productionOrderId,
                quantityKg: Number(execution.quantityProduced),
                pieceEarnings: execution.pieceEarnings,
                pieceRateSnapshot: execution.pieceRateSnapshot,
                pieceMachineType: execution.pieceMachineType,
                machineType: machine.type,
            },
        ];
    });
}

async function loadFrozenExecutionIds(
    tx: DbTx,
    rows: readonly DayRow[],
): Promise<Set<string>> {
    const orderIds = new Set(rows.map((row) => row.productionOrderId));
    const frozen = new Set<string>();
    for (const orderId of orderIds) {
        const period = await readCostPeriod(tx, orderId);
        for (const id of period?.executionIds ?? []) {
            frozen.add(id);
        }
    }
    return frozen;
}

function toOptionalNumber(value: Prisma.Decimal | null): number | null {
    return value == null ? null : Number(value);
}

/** Only ACTIVE rates with a positive base rate pay; anything else leaves the rows unpaid. */
async function loadRateConfigs(
    tx: DbTx,
    rows: readonly DayRow[],
): Promise<Map<MachineType, PieceRateConfig>> {
    const machineTypes = [...new Set(rows.map((row) => row.machineType))];
    const rates = await tx.processPieceRate.findMany({
        where: { machineType: { in: machineTypes } },
        select: {
            machineType: true,
            ratePerKg: true,
            status: true,
            tierThresholdKg: true,
            upperRatePerKg: true,
        },
    });
    return new Map(
        rates
            .filter(
                (rate) =>
                    rate.status === 'ACTIVE' && Number(rate.ratePerKg) > 0,
            )
            .map((rate): [MachineType, PieceRateConfig] => [
                rate.machineType,
                {
                    ratePerKg: Number(rate.ratePerKg),
                    tierThresholdKg: toOptionalNumber(rate.tierThresholdKg),
                    upperRatePerKg: toOptionalNumber(rate.upperRatePerKg),
                },
            ]),
    );
}

/** Operator-days of the order's open shells; a close rewrites them, so a stop locks them up front. */
export async function openShellPieceDayRefs(
    tx: DbTx,
    productionOrderId: string,
): Promise<PieceDayRef[]> {
    return tx.productionExecution.findMany({
        where: { productionOrderId, endTime: null, status: { not: 'VOIDED' } },
        select: { operatorId: true, startTime: true },
    });
}

function groupByMachineType(
    rows: readonly DayRow[],
): Map<MachineType, DayRow[]> {
    const groups = new Map<MachineType, DayRow[]>();
    for (const row of rows) {
        groups.set(row.machineType, [
            ...(groups.get(row.machineType) ?? []),
            row,
        ]);
    }
    return groups;
}

function sumEarnings(rows: readonly DayRow[]): number {
    return rows.reduce((sum, row) => sum + Number(row.pieceEarnings ?? 0), 0);
}

function planMachineGroup(
    rows: readonly DayRow[],
    frozenIds: ReadonlySet<string>,
    config: PieceRateConfig | null,
): Map<string, PieceLineEarnings> {
    const sealed = rows.filter((row) => frozenIds.has(row.id));
    const open = rows.filter((row) => !frozenIds.has(row.id));
    return planGroupEarnings({
        rows: open.map((row) => ({ id: row.id, quantityKg: row.quantityKg })),
        // Jumlah eksak: selisih float di batas akan mengubah tarif seluruh hari.
        dayKg: sumQuantities(rows.map((row) => row.quantityKg)),
        frozenEarnings: sumEarnings(sealed),
        config,
    });
}

/** Target snapshot for every open row; sealed rows get no target and are never written. */
function planDayRows(
    rows: readonly DayRow[],
    frozenIds: ReadonlySet<string>,
    configs: ReadonlyMap<MachineType, PieceRateConfig>,
): Map<string, RowSnapshot> {
    const targets = new Map<string, RowSnapshot>();
    for (const [machineType, typeRows] of groupByMachineType(rows)) {
        const plan = planMachineGroup(
            typeRows,
            frozenIds,
            configs.get(machineType) ?? null,
        );
        for (const row of typeRows) {
            if (frozenIds.has(row.id)) continue;
            targets.set(row.id, toRowSnapshot(row, plan.get(row.id)));
        }
    }
    return targets;
}

function toRowSnapshot(
    row: DayRow,
    plan: PieceLineEarnings | undefined,
): RowSnapshot {
    if (row.quantityKg <= 0 || !plan) return EMPTY_SNAPSHOT;
    return {
        pieceRateSnapshot: plan.ratePerKg,
        pieceEarnings: plan.earnings,
        pieceMachineType: row.machineType,
    };
}

function sameAmount(
    current: Prisma.Decimal | null,
    next: number | null,
): boolean {
    if (current == null || next == null) return current == null && next == null;
    return Math.abs(Number(current) - next) < AMOUNT_TOLERANCE;
}

function isSameSnapshot(row: DayRow, target: RowSnapshot): boolean {
    return (
        sameAmount(row.pieceRateSnapshot, target.pieceRateSnapshot) &&
        sameAmount(row.pieceEarnings, target.pieceEarnings) &&
        row.pieceMachineType === target.pieceMachineType
    );
}

function toDecimal(value: number | null): Prisma.Decimal | null {
    return value == null ? null : new Prisma.Decimal(value);
}

export async function writePieceRowChanges(
    tx: DbTx,
    changes: readonly PieceRowChange[],
): Promise<void> {
    for (const { id, after } of changes) {
        await tx.productionExecution.update({
            where: { id },
            data: {
                pieceRateSnapshot: toDecimal(after.pieceRateSnapshot),
                pieceEarnings: toDecimal(after.pieceEarnings),
                pieceMachineType: after.pieceMachineType,
            },
        });
    }
}
