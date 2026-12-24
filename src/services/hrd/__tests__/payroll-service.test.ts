import { describe, it, expect, vi, beforeEach } from 'vitest';
import { calcPieceEarnings } from '../piece-rate-helpers';
import { PayrollService } from '../payroll-service';
import { isLastWeekOfMonth, monthEndContainedInWeek } from '../week-range';

function dec(n: number) {
  return { toNumber: () => n, valueOf: () => n } as any;
}

describe('calcPieceEarnings', () => {
  it('rounds qty × rate to 2 decimals', () => {
    expect(calcPieceEarnings(100, 150)).toBe(15000);
    expect(calcPieceEarnings(1.5, 100)).toBe(150);
  });

  it('returns 0 for non-positive inputs', () => {
    expect(calcPieceEarnings(0, 150)).toBe(0);
    expect(calcPieceEarnings(10, 0)).toBe(0);
  });
});

describe('isLastWeekOfMonth / monthEndContainedInWeek', () => {
  it('detects week containing month-end (Jul 27–Aug 2 contains Jul 31)', () => {
    const start = new Date('2026-07-27T00:00:00.000Z');
    const end = new Date('2026-08-02T23:59:59.999Z');
    expect(isLastWeekOfMonth(start, end)).toBe(true);
    expect(monthEndContainedInWeek(start, end)).toEqual({ year: 2026, month: 7 });
  });

  it('returns false for mid-month week', () => {
    const start = new Date('2026-07-13T00:00:00.000Z');
    const end = new Date('2026-07-19T23:59:59.999Z');
    expect(isLastWeekOfMonth(start, end)).toBe(false);
    expect(monthEndContainedInWeek(start, end)).toBeNull();
  });

  it('detects last full week of August 2026 (Aug 24–30 contains Aug 31? no; Aug 31–Sep 6 does)', () => {
    // Aug 31 2026 is Monday → week Aug 31 – Sep 6
    const start = new Date('2026-08-31T00:00:00.000Z');
    const end = new Date('2026-09-06T23:59:59.999Z');
    expect(isLastWeekOfMonth(start, end)).toBe(true);
    expect(monthEndContainedInWeek(start, end)).toEqual({ year: 2026, month: 8 });
  });
});

describe('PayrollService dual pay', () => {
  const mockDb = {
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    productionExecution: { findMany: vi.fn() },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const weekStart = new Date('2026-07-13T00:00:00.000Z');
  const weekEnd = new Date('2026-07-19T23:59:59.999Z');

  it('DAILY: sums attendance earnings, ignores production', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-1', name: 'Budi', code: 'EMP-001', payType: 'DAILY',
      bpjsParticipant: false, bpjsEmployeeDeduction: null,
    } as any);
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([
      {
        workDate: new Date('2026-07-14T00:00:00.000Z'),
        status: 'PRESENT',
        actualHours: dec(8),
        overtimeHours: dec(0),
        dailyEarnings: dec(100000),
        overtimeEarnings: dec(0),
        totalEarnings: dec(100000),
        workShift: { name: 'Pagi-8' },
      },
    ] as any);

    const result = await PayrollService.getWeeklyPayroll(mockDb as any, 'emp-1', weekStart, weekEnd);

    expect(result.payType).toBe('DAILY');
    expect(result.totalEarnings).toBe(100000);
    expect(result.totalPieceEarnings).toBe(0);
    expect(result.bpjsDeduction).toBe(0);
    expect(result.isBpjsWeek).toBe(false);
    expect(result.netPay).toBe(100000);
    expect(mockDb.productionExecution.findMany).not.toHaveBeenCalled();
  });

  it('DAILY: deducts full monthly BPJS on last week of month only', async () => {
    // Week containing Jul 31 2026 (Fri) → Mon Jul 27 – Sun Aug 2
    const lastWeekStart = new Date('2026-07-27T00:00:00.000Z');
    const lastWeekEnd = new Date('2026-08-02T23:59:59.999Z');
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-1', name: 'Budi', code: 'EMP-001', payType: 'DAILY',
      bpjsParticipant: true, bpjsEmployeeDeduction: dec(150_000),
    } as any);
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([
      {
        workDate: new Date('2026-07-28T00:00:00.000Z'),
        status: 'PRESENT',
        actualHours: dec(8),
        overtimeHours: dec(0),
        dailyEarnings: dec(500_000),
        overtimeEarnings: dec(0),
        totalEarnings: dec(500_000),
        workShift: { name: 'Pagi-8' },
      },
    ] as any);

    const result = await PayrollService.getWeeklyPayroll(
      mockDb as any, 'emp-1', lastWeekStart, lastWeekEnd,
    );

    expect(result.isBpjsWeek).toBe(true);
    expect(result.bpjsDeduction).toBe(150_000);
    expect(result.totalEarnings).toBe(500_000);
    expect(result.netPay).toBe(350_000);
  });

  it('DAILY: no BPJS mid-month even if participant', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-1', name: 'Budi', code: 'EMP-001', payType: 'DAILY',
      bpjsParticipant: true, bpjsEmployeeDeduction: dec(150_000),
    } as any);
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([] as any);

    const result = await PayrollService.getWeeklyPayroll(mockDb as any, 'emp-1', weekStart, weekEnd);

    expect(result.isBpjsWeek).toBe(false);
    expect(result.bpjsDeduction).toBe(0);
  });

  it('MONTHLY: never deducts BPJS on weekly payroll', async () => {
    const lastWeekStart = new Date('2026-07-27T00:00:00.000Z');
    const lastWeekEnd = new Date('2026-08-02T23:59:59.999Z');
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-m', name: 'Sari', code: 'EMP-M', payType: 'MONTHLY',
      bpjsParticipant: true, bpjsEmployeeDeduction: dec(200_000),
    } as any);
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([] as any);

    const result = await PayrollService.getWeeklyPayroll(
      mockDb as any, 'emp-m', lastWeekStart, lastWeekEnd,
    );

    expect(result.isBpjsWeek).toBe(true);
    expect(result.bpjsDeduction).toBe(0);
  });

  it('PIECE: pays only when PRESENT same day + rate present', async () => {
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-2', name: 'Ani', code: 'EMP-002', payType: 'PIECE',
      bpjsParticipant: false, bpjsEmployeeDeduction: null,
    } as any);
    // PRESENT on 14 Jul only
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([
      {
        workDate: new Date('2026-07-14T00:00:00.000Z'),
        status: 'PRESENT',
        actualHours: dec(8),
        overtimeHours: dec(0),
        dailyEarnings: dec(999), // must be forced to 0 for PIECE total
        overtimeEarnings: dec(0),
        totalEarnings: dec(999),
        workShift: { name: 'Pagi-8' },
      },
    ] as any);

    // 100kg with rate on 14 Jul (paid), 50kg on 15 Jul no attendance (unpaid)
    vi.mocked(mockDb.productionExecution.findMany).mockResolvedValue([
      {
        id: 'ex-1',
        startTime: new Date('2026-07-14T03:00:00.000Z'), // 10:00 WIB → 14 Jul
        quantityProduced: dec(100),
        pieceRateSnapshot: dec(150),
        pieceEarnings: dec(15000),
        pieceMachineType: 'EXTRUDER',
      },
      {
        id: 'ex-2',
        startTime: new Date('2026-07-15T03:00:00.000Z'), // 15 Jul no attendance
        quantityProduced: dec(50),
        pieceRateSnapshot: dec(150),
        pieceEarnings: dec(7500),
        pieceMachineType: 'EXTRUDER',
      },
      {
        id: 'ex-3',
        startTime: new Date('2026-07-14T05:00:00.000Z'), // same day, rate missing
        quantityProduced: dec(20),
        pieceRateSnapshot: null,
        pieceEarnings: null,
        pieceMachineType: 'EXTRUDER',
      },
    ] as any);

    const result = await PayrollService.getWeeklyPayroll(mockDb as any, 'emp-2', weekStart, weekEnd);

    expect(result.payType).toBe('PIECE');
    expect(result.totalPieceEarnings).toBe(15000);
    expect(result.totalKgPaid).toBe(100);
    expect(result.totalKgUnpaid).toBe(70); // 50 + 20
    expect(result.totalDailyEarnings).toBe(0);
    expect(result.totalEarnings).toBe(15000);
    expect(result.exceptions).toHaveLength(2);
    expect(result.exceptions.map((e) => e.reason).sort()).toEqual(['NO_ATTENDANCE', 'RATE_MISSING']);
    // Tarif hari itu ikut ke baris hari untuk dicetak di slip.
    expect(result.days.find((d) => d.date === '2026-07-14')?.pieceRate).toBe(150);
    expect(result.days.find((d) => d.date === '2026-07-15')?.pieceRate).toBeNull();
  });
});

describe('PayrollService PIECE week gate (WIB calendar boundaries)', () => {
  const mockDb = {
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    productionExecution: { findMany: vi.fn() },
  };
  // Mon 13 Jul – Sun 19 Jul 2026 (UTC calendar bounds, as startOfWeek/endOfWeek)
  const weekStart = new Date('2026-07-13T00:00:00.000Z');
  const weekEnd = new Date('2026-07-19T23:59:59.999Z');

  function execution(id: string, startTime: string, kg: number) {
    return {
      id,
      startTime: new Date(startTime),
      quantityProduced: dec(kg),
      pieceRateSnapshot: dec(100),
      pieceEarnings: dec(kg * 100),
      pieceMachineType: 'EXTRUDER',
    };
  }

  function presentOn(date: string) {
    return {
      workDate: new Date(date + 'T00:00:00.000Z'),
      status: 'PRESENT',
      actualHours: dec(8),
      overtimeHours: dec(0),
      dailyEarnings: dec(0),
      overtimeEarnings: dec(0),
      totalEarnings: dec(0),
      workShift: { name: 'Pagi-8' },
    };
  }

  async function runWeek() {
    vi.clearAllMocks();
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue({
      id: 'emp-p', name: 'Ani', code: 'EMP-P', payType: 'PIECE',
      bpjsParticipant: false, bpjsEmployeeDeduction: null,
    } as any);
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue(
      ['2026-07-13', '2026-07-19'].map(presentOn) as any,
    );
    vi.mocked(mockDb.productionExecution.findMany).mockResolvedValue([
      execution('prev-sun-2330-wib', '2026-07-12T16:30:00.000Z', 1), // Sun 12 Jul 23:30 WIB (last week)
      execution('mon-0030-wib', '2026-07-12T17:30:00.000Z', 10), // Mon 13 Jul 00:30 WIB
      execution('mon-0800-wib', '2026-07-13T01:00:00.000Z', 20), // Mon 13 Jul 08:00 WIB
      execution('sun-2330-wib', '2026-07-19T16:30:00.000Z', 30), // Sun 19 Jul 23:30 WIB
      execution('next-mon-0030-wib', '2026-07-19T17:30:00.000Z', 40), // Mon 20 Jul 00:30 WIB (next week)
    ] as any);
    return PayrollService.getWeeklyPayroll(mockDb as any, 'emp-p', weekStart, weekEnd);
  }

  it('excludes an execution dated the following Monday (WIB) from this week', async () => {
    const result = await runWeek();

    const ids = result.pieceLines.map((l) => l.executionId);
    expect(ids).not.toContain('next-mon-0030-wib');
    expect(result.exceptions.map((e) => e.executionId)).not.toContain('next-mon-0030-wib');
    expect(result.totalKgUnpaid).toBe(0);
  });

  it('includes Sunday 23:30 WIB, Monday 00:30 WIB and Monday 08:00 WIB of this week', async () => {
    const result = await runWeek();

    const ids = result.pieceLines.map((l) => l.executionId).sort();
    expect(ids).toEqual(['mon-0030-wib', 'mon-0800-wib', 'sun-2330-wib']);
    expect(result.totalKgPaid).toBe(60);
  });

  it('excludes the previous Sunday 23:30 WIB execution', async () => {
    const result = await runWeek();

    expect(result.pieceLines.map((l) => l.executionId)).not.toContain('prev-sun-2330-wib');
  });
});

describe('PayrollService incomplete days (clock-in without clock-out, wage 0)', () => {
  const mockDb = {
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    productionExecution: { findMany: vi.fn() },
  };
  const weekStart = new Date('2026-07-13T00:00:00.000Z');
  const weekEnd = new Date('2026-07-19T23:59:59.999Z');

  function employee(payType: string) {
    return {
      id: 'emp-x', name: 'Fiktif', code: 'EMP-X', payType,
      bpjsParticipant: false, bpjsEmployeeDeduction: null,
    } as any;
  }

  function record(
    workDate: string,
    opts: {
      status?: string;
      clockIn?: string | null;
      clockOut?: string | null;
      total?: number;
      shift?: string;
    } = {},
  ) {
    const total = opts.total ?? 0;
    return {
      workDate: new Date(workDate + 'T00:00:00.000Z'),
      status: opts.status ?? 'PRESENT',
      clockInAt:
        opts.clockIn === undefined
          ? new Date(workDate + 'T01:00:00.000Z')
          : opts.clockIn === null
            ? null
            : new Date(opts.clockIn),
      clockOutAt: opts.clockOut == null ? null : new Date(opts.clockOut),
      actualHours: dec(0),
      overtimeHours: dec(0),
      dailyEarnings: dec(total),
      overtimeEarnings: dec(0),
      totalEarnings: dec(total),
      workShift: { name: opts.shift ?? 'Pagi-8' },
    };
  }

  async function run(payType: string, records: unknown[]) {
    vi.clearAllMocks();
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue(employee(payType));
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue(records as any);
    vi.mocked(mockDb.productionExecution.findMany).mockResolvedValue([] as any);
    return PayrollService.getWeeklyPayroll(mockDb as any, 'emp-x', weekStart, weekEnd);
  }

  it('DAILY: counts two days without clock-out and zero wage, with their dates', async () => {
    const result = await run('DAILY', [
      record('2026-07-14'),
      record('2026-07-16'),
    ]);

    expect(result.incompleteDays).toBe(2);
    expect(result.incompleteDates).toEqual(['2026-07-14', '2026-07-16']);
  });

  it('DAILY: two open shifts on the same work date count as one day', async () => {
    const result = await run('DAILY', [
      record('2026-07-14', { shift: 'Pagi' }),
      record('2026-07-14', { shift: 'Malam' }),
    ]);

    expect(result.incompleteDays).toBe(1);
    expect(result.incompleteDates).toEqual(['2026-07-14']);
  });

  it('DAILY: daysWorked counts distinct work dates, not shift records', async () => {
    const result = await run('DAILY', [
      record('2026-07-14', { shift: 'Pagi' }),
      record('2026-07-14', { shift: 'Malam' }),
      record('2026-07-15'),
    ]);

    expect(result.daysWorked).toBe(2);
  });

  it('DAILY: a day with clock-out is not counted', async () => {
    const result = await run('DAILY', [
      record('2026-07-14', { clockOut: '2026-07-14T09:00:00.000Z' }),
    ]);

    expect(result.incompleteDays).toBe(0);
    expect(result.incompleteDates).toEqual([]);
  });

  it('DAILY: a day without clock-out but with wage > 0 is not counted', async () => {
    const result = await run('DAILY', [record('2026-07-14', { total: 100_000 })]);

    expect(result.incompleteDays).toBe(0);
    expect(result.incompleteDates).toEqual([]);
  });

  it('DAILY: ignores records without clock-in and non-PRESENT statuses', async () => {
    const result = await run('DAILY', [
      record('2026-07-14', { clockIn: null }),
      record('2026-07-15', { status: 'ABSENT' }),
    ]);

    expect(result.incompleteDays).toBe(0);
    expect(result.incompleteDates).toEqual([]);
  });

  it('PIECE and MONTHLY always report 0 / []', async () => {
    const open = [record('2026-07-14'), record('2026-07-16')];

    const piece = await run('PIECE', open);
    const monthly = await run('MONTHLY', open);

    expect(piece.incompleteDays).toBe(0);
    expect(piece.incompleteDates).toEqual([]);
    expect(monthly.incompleteDays).toBe(0);
    expect(monthly.incompleteDates).toEqual([]);
  });

  it('does not change wage figures: open days stay Rp0 and netPay is the sum of paid days', async () => {
    const result = await run('DAILY', [
      record('2026-07-14', { total: 120_000, clockOut: '2026-07-14T09:00:00.000Z' }),
      record('2026-07-15'),
      record('2026-07-16'),
    ]);

    expect(result.incompleteDays).toBe(2);
    expect(result.daysWorked).toBe(3);
    expect(result.totalDailyEarnings).toBe(120_000);
    expect(result.totalEarnings).toBe(120_000);
    expect(result.bpjsDeduction).toBe(0);
    expect(result.netPay).toBe(120_000);
  });

  it('getWeeklyPayrollForAll passes the fields through unchanged', async () => {
    vi.clearAllMocks();
    vi.mocked(mockDb.employee.findMany).mockResolvedValue([{ id: 'emp-x' }] as any);
    vi.mocked(mockDb.employee.findUnique).mockResolvedValue(employee('DAILY'));
    vi.mocked(mockDb.attendanceRecord.findMany).mockResolvedValue([
      record('2026-07-14'),
    ] as any);

    const [row] = await PayrollService.getWeeklyPayrollForAll(
      mockDb as any, weekStart, weekEnd,
    );

    expect(row.incompleteDays).toBe(1);
    expect(row.incompleteDates).toEqual(['2026-07-14']);
  });
});
