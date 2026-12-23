import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  allocateGroupEarnings,
  buildPieceSnapshotForOperator,
  calcPieceEarnings,
  calcTieredDayEarnings,
  planGroupEarnings,
  type PieceRateConfig,
} from '../piece-rate-helpers';

describe('buildPieceSnapshotForOperator', () => {
  const mockDb = {
    employee: { findUnique: vi.fn() },
    machine: { findUnique: vi.fn() },
    processPieceRate: { findUnique: vi.fn() },
  };

  beforeEach(() => vi.clearAllMocks());

  it('returns empty for DAILY operator', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({ payType: 'DAILY' } as any);
    const snap = await buildPieceSnapshotForOperator(mockDb as any, {
      operatorId: 'op-1',
      machineId: 'm-1',
      quantityProduced: 100,
    });
    expect(snap.pieceEarnings).toBeNull();
    expect(mockDb.processPieceRate.findUnique).not.toHaveBeenCalled();
  });

  it('snapshots rate × qty for PIECE operator', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({ payType: 'PIECE' } as any);
    vi.mocked(mockDb.machine.findUnique).mockResolvedValue({ type: 'EXTRUDER' } as any);
    vi.mocked(mockDb.processPieceRate.findUnique).mockResolvedValue({
      ratePerKg: new Prisma.Decimal(150),
      status: 'ACTIVE',
    } as any);

    const snap = await buildPieceSnapshotForOperator(mockDb as any, {
      operatorId: 'op-1',
      machineId: 'm-1',
      quantityProduced: 100,
    });

    expect(Number(snap.pieceRateSnapshot)).toBe(150);
    expect(Number(snap.pieceEarnings)).toBe(calcPieceEarnings(100, 150));
    expect(snap.pieceMachineType).toBe('EXTRUDER');
  });

  it('soft-fails when rate missing (machine type set, earnings null)', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({ payType: 'PIECE' } as any);
    vi.mocked(mockDb.machine.findUnique).mockResolvedValue({ type: 'PACKER' } as any);
    vi.mocked(mockDb.processPieceRate.findUnique).mockResolvedValue(null);

    const snap = await buildPieceSnapshotForOperator(mockDb as any, {
      operatorId: 'op-1',
      machineId: 'm-1',
      quantityProduced: 50,
    });

    expect(snap.pieceMachineType).toBe('PACKER');
    expect(snap.pieceEarnings).toBeNull();
    expect(snap.pieceRateSnapshot).toBeNull();
  });
});

const TIERED: PieceRateConfig = { ratePerKg: 100, tierThresholdKg: 300, upperRatePerKg: 150 };
const FLAT: PieceRateConfig = { ratePerKg: 120, tierThresholdKg: null, upperRatePerKg: null };

describe('calcTieredDayEarnings', () => {
  it('returns 0 for a day without kg', () => {
    expect(calcTieredDayEarnings(0, TIERED)).toBe(0);
  });

  it('pays every kg at the lower rate below the threshold', () => {
    expect(calcTieredDayEarnings(200, TIERED)).toBe(20000);
    expect(calcTieredDayEarnings(299.99, TIERED)).toBe(29999);
  });

  it('pays every kg at the upper rate exactly at the threshold', () => {
    expect(calcTieredDayEarnings(300, TIERED)).toBe(45000);
  });

  it('pays every kg at the upper rate above the threshold', () => {
    expect(calcTieredDayEarnings(300.01, TIERED)).toBe(45001.5);
    expect(calcTieredDayEarnings(330, TIERED)).toBe(49500);
  });

  it.each([
    [334.8, 167400],
    [313.6, 156800],
    [421.3, 210650],
    [475.5, 237750],
    [279.4, 111760],
    [345, 172500],
    [528, 264000],
  ])('pays %s kg with one rate (400 below 300, else 500)', (kg, expected) => {
    const config: PieceRateConfig = { ratePerKg: 400, tierThresholdKg: 300, upperRatePerKg: 500 };

    expect(calcTieredDayEarnings(kg, config)).toBe(expected);
  });

  it('uses the flat rate when no tier is set', () => {
    expect(calcTieredDayEarnings(330, FLAT)).toBe(330 * 120);
  });

  it('treats a half-filled tier as flat', () => {
    const halfTier: PieceRateConfig = { ratePerKg: 100, tierThresholdKg: 300, upperRatePerKg: null };
    expect(calcTieredDayEarnings(330, halfTier)).toBe(33000);
  });

  it('rounds the day total to whole cents', () => {
    const cfg: PieceRateConfig = { ratePerKg: 333.33, tierThresholdKg: null, upperRatePerKg: null };
    expect(calcTieredDayEarnings(1.0001, cfg)).toBe(333.36);
  });
});

describe('allocateGroupEarnings', () => {
  const sumOf = (values: Map<string, number>) =>
    Math.round([...values.values()].reduce((s, v) => s + v, 0) * 100);

  it('gives the leftover cent to the tie-broken smallest id when rounding is short', () => {
    const lines = [
      { id: 'a', quantityKg: 1 },
      { id: 'b', quantityKg: 1 },
      { id: 'c', quantityKg: 1 },
    ];
    const out = allocateGroupEarnings(lines, 100);
    expect(out.get('a')).toBe(33.34);
    expect(out.get('b')).toBe(33.33);
    expect(out.get('c')).toBe(33.33);
    expect(sumOf(out)).toBe(10000);
  });

  it('takes the rounding excess from the heaviest row when rounding is long', () => {
    const lines = [
      { id: 'a', quantityKg: 1 },
      { id: 'b', quantityKg: 1 },
      { id: 'c', quantityKg: 2 },
    ];
    const out = allocateGroupEarnings(lines, 0.1);
    expect(out.get('a')).toBe(0.03);
    expect(out.get('b')).toBe(0.03);
    expect(out.get('c')).toBe(0.04);
    expect(sumOf(out)).toBe(10);
  });

  it('matches the total exactly for a fractional split', () => {
    const lines = [
      { id: 'x', quantityKg: 123.4567 },
      { id: 'y', quantityKg: 76.5433 },
      { id: 'z', quantityKg: 0.5 },
    ];
    const out = allocateGroupEarnings(lines, 98765.43);
    expect(sumOf(out)).toBe(9876543);
  });

  it('gives 0 to rows without kg and does not let them absorb the remainder', () => {
    const lines = [
      { id: 'a', quantityKg: 0 },
      { id: 'b', quantityKg: 1 },
    ];
    const out = allocateGroupEarnings(lines, 100);
    expect(out.get('a')).toBe(0);
    expect(out.get('b')).toBe(100);
  });

  it('allocates zeros when the day has no kg, without dividing by zero', () => {
    const lines = [
      { id: 'a', quantityKg: 0 },
      { id: 'b', quantityKg: 0 },
    ];
    const out = allocateGroupEarnings(lines, 100);
    expect(out.get('a')).toBe(0);
    expect(out.get('b')).toBe(0);
  });

  it('returns an empty map for no lines', () => {
    expect(allocateGroupEarnings([], 100).size).toBe(0);
  });
});

describe('planGroupEarnings', () => {
  it('keeps flat per-row values identical to calcPieceEarnings', () => {
    const rows = [
      { id: 'a', quantityKg: 100.5 },
      { id: 'b', quantityKg: 33.3333 },
    ];
    const out = planGroupEarnings({ rows, dayKg: 133.8333, frozenEarnings: 0, config: FLAT });
    expect(out.get('a')).toEqual({ ratePerKg: 120, earnings: calcPieceEarnings(100.5, 120) });
    expect(out.get('b')).toEqual({ ratePerKg: 120, earnings: calcPieceEarnings(33.3333, 120) });
  });

  it('gives every row the single rate of the day total', () => {
    const rows = [
      { id: 'a', quantityKg: 100 },
      { id: 'b', quantityKg: 300 },
    ];
    // 400 kg sehari -> semua x 150
    const out = planGroupEarnings({ rows, dayKg: 400, frozenEarnings: 0, config: TIERED });
    expect(out.get('a')).toEqual({ ratePerKg: 150, earnings: 15000 });
    expect(out.get('b')).toEqual({ ratePerKg: 150, earnings: 45000 });
  });

  it('subtracts frozen earnings from the tiered total but counts frozen kg toward the tier', () => {
    const rows = [{ id: 'b', quantityKg: 200 }];
    // dayKg 400 (200 frozen + 200 open) -> 60000; frozen already carries 20000
    const out = planGroupEarnings({ rows, dayKg: 400, frozenEarnings: 20000, config: TIERED });
    expect(out.get('b')).toEqual({ ratePerKg: 200, earnings: 40000 });
  });

  it('floors the remainder at 0 when frozen earnings exceed the tiered total', () => {
    const rows = [{ id: 'b', quantityKg: 100 }];
    const out = planGroupEarnings({ rows, dayKg: 100, frozenEarnings: 99999, config: TIERED });
    expect(out.get('b')).toEqual({ ratePerKg: 0, earnings: 0 });
  });

  it('returns null rate and earnings when no active rate exists', () => {
    const rows = [{ id: 'a', quantityKg: 50 }];
    const out = planGroupEarnings({ rows, dayKg: 50, frozenEarnings: 0, config: null });
    expect(out.get('a')).toEqual({ ratePerKg: null, earnings: null });
  });
});
