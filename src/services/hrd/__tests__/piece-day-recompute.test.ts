import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  lockPieceDays,
  recomputePieceDays,
  recomputePieceGroup,
} from '../piece-day-recompute';
import { buildPieceSnapshotForOperator } from '../piece-rate-helpers';

const DAY = '2026-12-10';
const WIB_NOON = new Date('2026-12-10T05:00:00Z');

const receipt = (executionIds: string[]) => ({
  action: 'START_PRODUCTION_COST_PERIOD',
  entityType: 'ProductionOrder',
  entityId: 'po-1',
  changes: {
    version: 1,
    orderId: 'po-1',
    movementIds: ['m-1'],
    executionIds,
    sourceHash: 'a'.repeat(64),
    executionHash: 'b'.repeat(64),
    fingerprint: 'c'.repeat(64),
    historicalBalances: [],
  },
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'e-1',
  productionOrderId: 'po-1',
  startTime: WIB_NOON,
  quantityProduced: new Prisma.Decimal(100),
  pieceRateSnapshot: null,
  pieceEarnings: null,
  pieceMachineType: null,
  machine: { type: 'EXTRUDER' },
  ...overrides,
});

const flatRate = (machineType: string, ratePerKg = 150) => ({
  machineType,
  ratePerKg: new Prisma.Decimal(ratePerKg),
  status: 'ACTIVE',
  tierThresholdKg: null,
  upperRatePerKg: null,
});

const tierRate = {
  machineType: 'EXTRUDER',
  ratePerKg: new Prisma.Decimal(100),
  status: 'ACTIVE',
  tierThresholdKg: new Prisma.Decimal(300),
  upperRatePerKg: new Prisma.Decimal(150),
};

function fakeTx(options: { payType?: string; rows?: unknown[]; rates?: unknown[]; period?: unknown } = {}) {
  return {
    $queryRaw: vi.fn(async (..._args: unknown[]) => []),
    employee: {
      findUnique: vi.fn(async () => ({ payType: options.payType ?? 'PIECE' })),
    },
    productionExecution: {
      findMany: vi.fn(async () => options.rows ?? []),
      update: vi.fn(async (_args: { where: { id: string }; data: Record<string, unknown> }) => ({})),
    },
    processPieceRate: {
      findMany: vi.fn(async () => options.rates ?? []),
    },
    auditLog: {
      findUnique: vi.fn(async () => options.period ?? null),
    },
  };
}

type Tx = ReturnType<typeof fakeTx>;
const updatesOf = (tx: Tx) =>
  tx.productionExecution.update.mock.calls.map(([args]) => args as { where: { id: string }; data: Record<string, unknown> });
const numberOrNull = (value: unknown) => (value == null ? null : Number(value));

describe('recomputePieceGroup', () => {
  beforeEach(() => vi.clearAllMocks());

  it('leaves operators who are not PIECE untouched', async () => {
    const tx = fakeTx({ payType: 'DAILY', rows: [row()], rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(tx.productionExecution.findMany).not.toHaveBeenCalled();
    expect(tx.productionExecution.update).not.toHaveBeenCalled();
  });

  it('takes the operator-day lock before it reads the rows', async () => {
    const tx = fakeTx({ rows: [row()], rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(tx.$queryRaw.mock.calls[0][1]).toBe('piece-day:op-1:2026-12-10');
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.productionExecution.findMany.mock.invocationCallOrder[0],
    );
  });

  it('reads only non-voided executions of the operator around the WIB day', async () => {
    const tx = fakeTx({ rows: [] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(tx.productionExecution.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ operatorId: 'op-1', status: { not: 'VOIDED' } }),
      }),
    );
  });

  it('matches buildPieceSnapshotForOperator field for field on a flat machine', async () => {
    const rows = [
      row({ id: 'e-1', quantityProduced: new Prisma.Decimal(100.5) }),
      row({ id: 'e-2', quantityProduced: new Prisma.Decimal(33.3333) }),
    ];
    const tx = fakeTx({ rows, rates: [flatRate('EXTRUDER')] });
    const db = {
      employee: { findUnique: vi.fn(async () => ({ payType: 'PIECE' })) },
      machine: { findUnique: vi.fn(async () => ({ type: 'EXTRUDER' })) },
      processPieceRate: { findUnique: vi.fn(async () => ({ ratePerKg: new Prisma.Decimal(150), status: 'ACTIVE' })) },
    };
    const expectedE1 = await buildPieceSnapshotForOperator(db as never, { operatorId: 'op-1', machineId: 'm-1', quantityProduced: 100.5 });
    const expectedE2 = await buildPieceSnapshotForOperator(db as never, { operatorId: 'op-1', machineId: 'm-1', quantityProduced: 33.3333 });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    const byId = Object.fromEntries(updatesOf(tx).map((u) => [u.where.id, u.data]));
    expect(numberOrNull(byId['e-1'].pieceRateSnapshot)).toBe(numberOrNull(expectedE1.pieceRateSnapshot));
    expect(numberOrNull(byId['e-1'].pieceEarnings)).toBe(numberOrNull(expectedE1.pieceEarnings));
    expect(byId['e-1'].pieceMachineType).toBe(expectedE1.pieceMachineType);
    expect(numberOrNull(byId['e-2'].pieceEarnings)).toBe(numberOrNull(expectedE2.pieceEarnings));
    expect(byId['e-2'].pieceMachineType).toBe(expectedE2.pieceMachineType);
  });

  it('pays every row at the upper rate once the day total reaches the threshold', async () => {
    const rows = [
      row({ id: 'a', quantityProduced: new Prisma.Decimal(200) }),
      row({ id: 'b', quantityProduced: new Prisma.Decimal(150) }),
    ];
    const tx = fakeTx({ rows, rates: [tierRate] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    const byId = Object.fromEntries(updatesOf(tx).map((u) => [u.where.id, u.data]));
    expect(Number(byId.a.pieceEarnings)).toBe(30000);
    expect(Number(byId.a.pieceRateSnapshot)).toBe(150);
    expect(Number(byId.b.pieceEarnings)).toBe(22500);
    expect(Number(byId.b.pieceRateSnapshot)).toBe(150);
    expect(byId.a.pieceMachineType).toBe('EXTRUDER');
  });

  it('never writes sealed rows and subtracts their earnings from the tiered total', async () => {
    const rows = [
      row({ id: 'frozen-1', quantityProduced: new Prisma.Decimal(200), pieceEarnings: new Prisma.Decimal(20000) }),
      row({ id: 'b', quantityProduced: new Prisma.Decimal(200) }),
    ];
    const tx = fakeTx({ rows, rates: [tierRate], period: receipt(['frozen-1']) });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    const updates = updatesOf(tx);
    expect(updates.map((u) => u.where.id)).toEqual(['b']);
    expect(Number(updates[0].data.pieceEarnings)).toBe(40000);
    expect(Number(updates[0].data.pieceRateSnapshot)).toBe(200);
  });

  it('counts fractional kg that add up to exactly the threshold as reaching it', async () => {
    // 158.2 + 98.1 + 43.7 = 299.99999999999994 bila dijumlah sebagai float.
    const rows = [158.2, 98.1, 43.7].map((kg, index) =>
      row({ id: `e-${index}`, quantityProduced: new Prisma.Decimal(kg) }),
    );
    const tx = fakeTx({ rows, rates: [tierRate] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(updatesOf(tx).map((u) => Number(u.data.pieceRateSnapshot))).toEqual([150, 150, 150]);
    expect(updatesOf(tx).reduce((sum, u) => sum + Number(u.data.pieceEarnings), 0)).toBe(45000);
  });

  it('raises the earlier row when a later one pushes the day past the threshold', async () => {
    const first = row({
      id: 'a',
      quantityProduced: new Prisma.Decimal(200),
      pieceRateSnapshot: new Prisma.Decimal(100),
      pieceEarnings: new Prisma.Decimal(20000),
      pieceMachineType: 'EXTRUDER',
    });
    const tx = fakeTx({ rows: [first, row({ id: 'b' })], rates: [tierRate] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    const byId = Object.fromEntries(updatesOf(tx).map((u) => [u.where.id, u.data]));
    expect(Number(byId.a.pieceEarnings)).toBe(30000);
    expect(Number(byId.a.pieceRateSnapshot)).toBe(150);
    expect(Number(byId.b.pieceEarnings)).toBe(15000);
  });

  it('ignores rows whose WIB date is another day', async () => {
    const nextWibDay = new Date('2026-12-10T18:00:00Z'); // 2026-12-11 01:00 WIB
    const rows = [row({ id: 'day' }), row({ id: 'next', startTime: nextWibDay })];
    const tx = fakeTx({ rows, rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(updatesOf(tx).map((u) => u.where.id)).toEqual(['day']);
  });

  it('skips rows without a machine', async () => {
    const tx = fakeTx({ rows: [row({ machine: null })], rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(tx.productionExecution.update).not.toHaveBeenCalled();
  });

  it('sets zero-kg rows to the empty snapshot', async () => {
    const rows = [row({ id: 'z', quantityProduced: new Prisma.Decimal(0), pieceRateSnapshot: new Prisma.Decimal(150), pieceEarnings: new Prisma.Decimal(0), pieceMachineType: 'EXTRUDER' })];
    const tx = fakeTx({ rows, rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(updatesOf(tx)).toEqual([
      { where: { id: 'z' }, data: { pieceRateSnapshot: null, pieceEarnings: null, pieceMachineType: null } },
    ]);
  });

  it('keeps machine types apart and gives null rates when a type has no active rate', async () => {
    const rows = [
      row({ id: 'e1', machine: { type: 'EXTRUDER' } }),
      row({ id: 'p1', machine: { type: 'PACKER' }, quantityProduced: new Prisma.Decimal(40) }),
    ];
    const tx = fakeTx({ rows, rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    const byId = Object.fromEntries(updatesOf(tx).map((u) => [u.where.id, u.data]));
    expect(Number(byId.e1.pieceEarnings)).toBe(15000);
    expect(byId.p1).toEqual({ pieceRateSnapshot: null, pieceEarnings: null, pieceMachineType: 'PACKER' });
  });

  it('does not write a row whose snapshot already matches', async () => {
    const rows = [row({ pieceRateSnapshot: new Prisma.Decimal(150), pieceEarnings: new Prisma.Decimal(15000), pieceMachineType: 'EXTRUDER' })];
    const tx = fakeTx({ rows, rates: [flatRate('EXTRUDER')] });

    await recomputePieceGroup(tx as never, 'op-1', DAY);

    expect(tx.productionExecution.update).not.toHaveBeenCalled();
  });
});

describe('lockPieceDays and recomputePieceDays', () => {
  beforeEach(() => vi.clearAllMocks());

  it('locks distinct operator-days in sorted order, by WIB date, and skips rows without an operator', async () => {
    const tx = fakeTx();

    await lockPieceDays(tx as never, [
      { operatorId: 'op-b', startTime: WIB_NOON },
      { operatorId: null, startTime: WIB_NOON },
      { operatorId: 'op-a', startTime: new Date('2026-12-10T18:00:00Z') },
    ]);

    expect(tx.$queryRaw.mock.calls.map((call) => call[1])).toEqual([
      'piece-day:op-a:2026-12-11',
      'piece-day:op-b:2026-12-10',
    ]);
  });

  it('recomputes each distinct operator-day once', async () => {
    const tx = fakeTx({ rows: [], rates: [] });

    await recomputePieceDays(tx as never, [
      { operatorId: 'op-1', startTime: WIB_NOON },
      { operatorId: 'op-1', startTime: new Date('2026-12-10T06:00:00Z') },
    ]);

    expect(tx.employee.findUnique).toHaveBeenCalledTimes(1);
  });
});
