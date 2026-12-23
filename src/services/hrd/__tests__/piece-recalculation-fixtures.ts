/** DB tiruan bersama untuk tes hitung ulang upah borongan. Semua nama fiktif. */

import { Prisma } from '@prisma/client';
import { vi } from 'vitest';

export interface FakeExecution {
    id: string;
    operatorId: string;
    productionOrderId: string;
    startTime: Date;
    status: string;
    quantityProduced: Prisma.Decimal;
    pieceRateSnapshot: Prisma.Decimal | null;
    pieceEarnings: Prisma.Decimal | null;
    pieceMachineType: string | null;
}

export interface FakeOperator {
    name: string;
    code: string;
    payType: string;
}

interface FindWhere {
    operatorId?: string;
    startTime: { gte: Date; lt: Date };
    operator?: { payType: string };
}

export const OPERATORS: Record<string, FakeOperator> = {
    'op-a': { name: 'Fiktif Satu', code: 'EMP-1', payType: 'PIECE' },
    'op-b': { name: 'Fiktif Dua', code: 'EMP-2', payType: 'PIECE' },
    'op-c': { name: 'Fiktif Tiga', code: 'EMP-3', payType: 'PIECE' },
    'op-d': { name: 'Fiktif Harian', code: 'EMP-4', payType: 'DAILY' },
};

export const TIER_RATE = {
    machineType: 'EXTRUDER',
    ratePerKg: new Prisma.Decimal(400),
    status: 'ACTIVE',
    tierThresholdKg: new Prisma.Decimal(300),
    upperRatePerKg: new Prisma.Decimal(500),
};

const decimalOrNull = (value: number | null) =>
    value === null ? null : new Prisma.Decimal(value);

export function execution(
    id: string,
    operatorId: string,
    startTime: string,
    kg: number,
    paid: [rate: number, earnings: number] | null = null,
    overrides: Partial<FakeExecution> = {},
): FakeExecution {
    return {
        id,
        operatorId,
        productionOrderId: `po-${id}`,
        startTime: new Date(startTime),
        status: 'COMPLETED',
        quantityProduced: new Prisma.Decimal(kg),
        pieceRateSnapshot: decimalOrNull(paid?.[0] ?? null),
        pieceEarnings: decimalOrNull(paid?.[1] ?? null),
        pieceMachineType: paid ? 'EXTRUDER' : null,
        ...overrides,
    };
}

/** Catatan periode biaya: baris di dalamnya tersegel. */
export function costPeriod(orderId: string, executionIds: string[]) {
    return {
        action: 'START_PRODUCTION_COST_PERIOD',
        entityType: 'ProductionOrder',
        entityId: orderId,
        changes: {
            version: 1,
            orderId,
            movementIds: ['m-1'],
            executionIds,
            sourceHash: 'a'.repeat(64),
            executionHash: 'b'.repeat(64),
            fingerprint: 'c'.repeat(64),
            historicalBalances: [],
        },
    };
}

export function fakePieceDb(
    seed: FakeExecution[],
    periods: Record<string, ReturnType<typeof costPeriod>> = {},
) {
    let executions = seed;
    const matches = (where: FindWhere) => (row: FakeExecution) =>
        row.status !== 'VOIDED' &&
        row.startTime >= where.startTime.gte &&
        row.startTime < where.startTime.lt &&
        (!where.operatorId || row.operatorId === where.operatorId) &&
        (!where.operator ||
            OPERATORS[row.operatorId].payType === where.operator.payType);
    const db = {
        $queryRaw: vi.fn(async (..._args: unknown[]) => []),
        $transaction: vi.fn(
            async (
                work: (tx: unknown) => unknown,
                _options?: unknown,
            ): Promise<unknown> => work(db),
        ),
        employee: {
            findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
                payType: OPERATORS[where.id].payType,
            })),
        },
        productionExecution: {
            findMany: vi.fn(async ({ where }: { where: FindWhere }) =>
                executions.filter(matches(where)).map((row) => ({
                    ...row,
                    operator: OPERATORS[row.operatorId],
                    machine: { type: 'EXTRUDER' },
                })),
            ),
            update: vi.fn(
                async (args: {
                    where: { id: string };
                    data: Partial<FakeExecution>;
                }) => {
                    executions = executions.map((row) =>
                        row.id === args.where.id
                            ? { ...row, ...args.data }
                            : row,
                    );
                },
            ),
        },
        processPieceRate: { findMany: vi.fn(async () => [TIER_RATE]) },
        auditLog: {
            findUnique: vi.fn(
                async ({ where }: { where: { dedupeKey: string } }) =>
                    periods[where.dedupeKey.split(':')[1]] ?? null,
            ),
        },
    };
    return {
        db,
        rows: () => executions,
        add: (row: FakeExecution) => {
            executions = [...executions, row];
        },
    };
}

/**
 * Tiga operator-hari borongan: a (330 kg, naik), b (350 kg dua baris, naik),
 * c (279,4 kg, tetap), ditambah satu karyawan harian yang harus diabaikan.
 */
export function standardExecutions(): FakeExecution[] {
    return [
        execution('a1', 'op-a', '2026-12-18T02:00:00Z', 330, [409.09, 135000]),
        execution('b1', 'op-b', '2026-12-19T02:00:00Z', 200, [414.29, 82857.14]),
        execution('b2', 'op-b', '2026-12-19T05:00:00Z', 150, [414.29, 62142.86]),
        execution('c1', 'op-c', '2026-12-18T02:00:00Z', 279.4, [400, 111760]),
        execution('d1', 'op-d', '2026-12-18T02:00:00Z', 500),
    ];
}

export const RANGE = { from: '2026-12-18', to: '2026-12-24' };
