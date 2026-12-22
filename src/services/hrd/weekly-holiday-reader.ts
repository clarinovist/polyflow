/**
 * Pembaca libur perusahaan untuk gaji mingguan. Tarif libur dibayar mengikuti
 * riwayat gaji pada tanggal liburnya: libur bisa dicatat jauh hari sebelum
 * tarif karyawan naik. Tarif saat dicatat hanya cadangan bila riwayat kosong.
 */

import type { Prisma } from '@prisma/client';
import type { WeeklyHoliday } from './weekly-holiday';

type DbClient = Prisma.TransactionClient;

/** Akhir hari kalender WIB (17.00 UTC) dihitung dari tengah malam UTC tanggal itu. */
const WIB_DAY_END_OFFSET_MS = 17 * 60 * 60 * 1000;

interface RateChange {
    employeeId: string;
    changedAt: Date;
    dailyRate: Prisma.Decimal | null;
}

function wibDayEnd(date: Date): Date {
    return new Date(date.getTime() + WIB_DAY_END_OFFSET_MS);
}

/** `changes` urut naik menurut waktu; null bila belum ada riwayat sampai tanggal itu. */
function rateOnDate(
    changes: readonly RateChange[],
    employeeId: string,
    date: Date,
): number | null {
    const end = wibDayEnd(date);
    const latest = changes
        .filter((c) => c.employeeId === employeeId && c.changedAt < end)
        .at(-1);
    return latest?.dailyRate == null ? null : Number(latest.dailyRate);
}

function findHolidayRows(
    db: DbClient,
    employeeIds: string[],
    weekStart: Date,
    weekEnd: Date,
) {
    return db.companyHolidayEmployee.findMany({
        where: {
            employeeId: { in: employeeIds },
            date: { gte: weekStart, lte: weekEnd },
        },
        select: {
            employeeId: true,
            date: true,
            dailyRateSnapshot: true,
            holiday: { select: { name: true, isPaid: true } },
        },
    });
}

type HolidayRow = Awaited<ReturnType<typeof findHolidayRows>>[number];

async function findRateChanges(
    db: DbClient,
    paidRows: readonly HolidayRow[],
): Promise<RateChange[]> {
    if (paidRows.length === 0) return [];
    const lastDate = new Date(
        Math.max(...paidRows.map((row) => row.date.getTime())),
    );
    return db.employeeSalaryHistory.findMany({
        where: {
            employeeId: { in: [...new Set(paidRows.map((r) => r.employeeId))] },
            dailyRate: { not: null },
            changedAt: { lt: wibDayEnd(lastDate) },
        },
        select: { employeeId: true, changedAt: true, dailyRate: true },
        orderBy: { changedAt: 'asc' },
    });
}

/** Libur per karyawan di minggu gajian; riwayat gaji dibaca hanya bila ada yang dibayar. */
export async function loadWeeklyHolidays(
    db: DbClient,
    employeeIds: string[],
    weekStart: Date,
    weekEnd: Date,
): Promise<Map<string, readonly WeeklyHoliday[]>> {
    const rows = await findHolidayRows(db, employeeIds, weekStart, weekEnd);
    const changes = await findRateChanges(
        db,
        rows.filter((row) => row.holiday.isPaid),
    );
    const grouped = new Map<string, WeeklyHoliday[]>();
    for (const row of rows) {
        const holiday = {
            date: row.date.toISOString().slice(0, 10),
            name: row.holiday.name,
            isPaid: row.holiday.isPaid,
            dailyRate:
                rateOnDate(changes, row.employeeId, row.date) ??
                Number(row.dailyRateSnapshot ?? 0),
        };
        grouped.set(row.employeeId, [
            ...(grouped.get(row.employeeId) ?? []),
            holiday,
        ]);
    }
    return grouped;
}
