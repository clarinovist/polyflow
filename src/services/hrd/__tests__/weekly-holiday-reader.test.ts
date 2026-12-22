import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadWeeklyHolidays } from '../weekly-holiday-reader';

const db = {
    companyHolidayEmployee: { findMany: vi.fn() },
    employeeSalaryHistory: { findMany: vi.fn() },
};
const client = db as never;
const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const WEEK = [utc('2026-12-25'), utc('2026-12-31')] as const;

function holidayRow(isPaid = true) {
    return {
        employeeId: 'emp-1',
        date: utc('2026-12-25'),
        dailyRateSnapshot: 88000,
        holiday: { name: 'Libur uji', isPaid },
    };
}
const raise = (changedAt: string, dailyRate: number) => ({
    employeeId: 'emp-1',
    changedAt: new Date(changedAt),
    dailyRate,
});

async function rateOf(history: ReturnType<typeof raise>[]) {
    db.employeeSalaryHistory.findMany.mockResolvedValue(history);
    const holidays = await loadWeeklyHolidays(client, ['emp-1'], ...WEEK);
    return holidays.get('emp-1')?.[0].dailyRate;
}

beforeEach(() => {
    vi.clearAllMocks();
    db.companyHolidayEmployee.findMany.mockResolvedValue([holidayRow()]);
});

describe('tarif libur dibayar', () => {
    it('memakai tarif yang berlaku di tanggal libur, bukan saat libur dicatat', async () => {
        expect(
            await rateOf([
                raise('2026-07-01T03:00:00Z', 88000),
                raise('2026-12-23T03:00:00Z', 90000),
            ]),
        ).toBe(90000);
    });

    it('kenaikan di hari libur itu sendiri (WIB) sudah berlaku', async () => {
        expect(await rateOf([raise('2026-12-25T16:59:59Z', 90000)])).toBe(
            90000,
        );
    });

    it('kenaikan sesudah hari libur (WIB) tidak mengubahnya', async () => {
        expect(
            await rateOf([
                raise('2026-07-01T03:00:00Z', 88000),
                raise('2026-12-25T17:00:00Z', 95000),
            ]),
        ).toBe(88000);
    });

    it('tanpa riwayat gaji memakai tarif saat libur dicatat', async () => {
        expect(await rateOf([])).toBe(88000);
    });

    it('tidak membaca riwayat gaji bila tidak ada libur dibayar', async () => {
        db.companyHolidayEmployee.findMany.mockResolvedValue([
            holidayRow(false),
        ]);
        await loadWeeklyHolidays(client, ['emp-1'], ...WEEK);
        expect(db.employeeSalaryHistory.findMany).not.toHaveBeenCalled();
    });
});
