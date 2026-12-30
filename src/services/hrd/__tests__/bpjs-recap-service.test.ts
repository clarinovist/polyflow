import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BpjsRecapService } from '@/services/hrd/bpjs-recap-service';

function dec(n: number) {
  return { toNumber: () => n, valueOf: () => n, [Symbol.toPrimitive]: () => n };
}

describe('BpjsRecapService.getRecap', () => {
  const mockDb = {
    employee: { findMany: vi.fn() },
    payrollPeriod: { findFirst: vi.fn() },
    payslip: { findMany: vi.fn() },
    appSetting: { findUnique: vi.fn() },
  };

  const shopfloor = {
    id: 'e1',
    code: 'EMP-1',
    name: 'Ali',
    payType: 'DAILY',
    status: 'ACTIVE',
    bpjsEmployeeDeduction: dec(150_000),
    bpjsEmployerCost: dec(200_000),
    bpjsKesehatanNo: 'K1',
    bpjsKetenagakerjaanNo: 'T1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Tenant belum menyimpan aturan gaji mingguan → aturan bawaan.
    mockDb.appSetting.findUnique.mockResolvedValue(null);
  });

  it('defaults to the month-end week of a Monday–Sunday pay week', async () => {
    mockDb.employee.findMany.mockResolvedValue([shopfloor]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 7);

    expect(res.bpjsTiming).toBe('MONTH_END_WEEK');
    expect(res.bpjsWeekStart).toBe('2026-07-27T00:00:00.000Z');
    expect(res.bpjsWeekEnd).toBe('2026-08-02T23:59:59.999Z');
  });

  it('follows the pay week and the split timing chosen by the tenant', async () => {
    mockDb.appSetting.findUnique.mockResolvedValue({
      value: JSON.stringify({ weekStartDay: 5, bpjs: { timing: 'EVERY_WEEK' } }),
    });
    mockDb.employee.findMany.mockResolvedValue([shopfloor]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 7);

    // 31 Jul 2026 = Jumat → minggu gajian Jumat–Kamis yang memuatnya.
    expect(res.bpjsTiming).toBe('EVERY_WEEK');
    expect(res.bpjsWeekStart).toBe('2026-07-31T00:00:00.000Z');
    expect(res.bpjsWeekEnd).toBe('2026-08-06T23:59:59.999Z');
    expect(res.rows[0].source).toBe('WEEKLY_SPLIT');
    expect(res.rows[0].actualDeducted).toBe(150_000);
  });

  it('shows the second pay week when BPJS is deducted there', async () => {
    mockDb.appSetting.findUnique.mockResolvedValue({
      value: JSON.stringify({ weekStartDay: 5, bpjs: { timing: 'SECOND_WEEK' } }),
    });
    mockDb.employee.findMany.mockResolvedValue([shopfloor]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2027, 1);

    expect(res.bpjsWeekStart).toBe('2027-01-08T00:00:00.000Z');
    expect(res.bpjsWeekEnd).toBe('2027-01-14T23:59:59.999Z');
    expect(res.rows[0].source).toBe('WEEKLY_SECOND');
    expect(res.rows[0].actualDeducted).toBe(150_000);
  });

  it('shows the period that carries BPJS moved by a special cut-off', async () => {
    mockDb.appSetting.findUnique.mockResolvedValue({
      value: JSON.stringify({
        weekStartDay: 5,
        cutoffs: [
          {
            cutoffDate: '2026-12-29',
            minDaysPresent: null,
            nextMinDaysPresent: null,
            bpjs: 'NEXT_PERIOD',
          },
        ],
      }),
    });
    mockDb.employee.findMany.mockResolvedValue([shopfloor]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 12);

    expect(res.bpjsWeekStart).toBe('2026-12-30T00:00:00.000Z');
    expect(res.bpjsWeekEnd).toBe('2027-01-07T23:59:59.999Z');
  });

  it('shopfloor participant uses master deduction as actual (WEEKLY_LAST)', async () => {
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'e1',
        code: 'EMP-1',
        name: 'Ali',
        payType: 'DAILY',
        status: 'ACTIVE',
        bpjsEmployeeDeduction: dec(150_000),
        bpjsEmployerCost: dec(200_000),
        bpjsKesehatanNo: 'K1',
        bpjsKetenagakerjaanNo: 'T1',
      },
    ]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 7);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].actualDeducted).toBe(150_000);
    expect(res.rows[0].source).toBe('WEEKLY_LAST');
    expect(res.rows[0].employerCostMaster).toBe(200_000);
    expect(res.totals.participants).toBe(1);
    expect(res.totals.sumActualDeducted).toBe(150_000);
  });

  it('MONTHLY uses payslip bpjs when period exists', async () => {
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'e2',
        code: 'EMP-2',
        name: 'Budi',
        payType: 'MONTHLY',
        status: 'ACTIVE',
        bpjsEmployeeDeduction: dec(100_000),
        bpjsEmployerCost: dec(120_000),
        bpjsKesehatanNo: null,
        bpjsKetenagakerjaanNo: null,
      },
    ]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1' });
    mockDb.payslip.findMany.mockResolvedValue([
      { employeeId: 'e2', bpjsDeduction: dec(99_000) },
    ]);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 7);
    expect(res.rows[0].actualDeducted).toBe(99_000);
    expect(res.rows[0].source).toBe('MONTHLY_SLIP');
  });

  it('MONTHLY without payslip marks belum potong (NONE)', async () => {
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'e3',
        code: 'EMP-3',
        name: 'Citra',
        payType: 'MONTHLY',
        status: 'ACTIVE',
        bpjsEmployeeDeduction: dec(100_000),
        bpjsEmployerCost: dec(0),
        bpjsKesehatanNo: null,
        bpjsKetenagakerjaanNo: null,
      },
    ]);
    mockDb.payrollPeriod.findFirst.mockResolvedValue(null);

    const res = await BpjsRecapService.getRecap(mockDb as never, 2026, 7);
    expect(res.rows[0].actualDeducted).toBe(0);
    expect(res.rows[0].source).toBe('NONE');
  });
});
