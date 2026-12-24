/**
 * Pembaca pengaturan tenant "prorata karyawan baru" (gaji bulanan): apakah hari
 * kerja sebelum tanggal masuk dipotong. Penyimpanan + audit ada di
 * payroll-prorate-setting-writer.ts.
 */

import type { Prisma } from '@prisma/client';
import { logger } from '@/lib/config/logger';

export const PRORATE_NEW_EMPLOYEE_KEY = 'payroll.monthly.prorateNewEmployee';

/** Berlaku bila belum ada baris pengaturan atau nilainya rusak. */
const DEFAULT_PRORATE_NEW_EMPLOYEE = true;

/** PrismaClient maupun klien transaksi. */
type DbClient = Prisma.TransactionClient;

export async function readProrateNewEmployee(db: DbClient): Promise<boolean> {
    const row = await db.appSetting.findUnique({
        where: { key: PRORATE_NEW_EMPLOYEE_KEY },
        select: { value: true },
    });
    if (!row) return DEFAULT_PRORATE_NEW_EMPLOYEE;
    if (row.value === 'true') return true;
    if (row.value === 'false') return false;
    logger.warn('Pengaturan prorata karyawan baru rusak; memakai bawaan', {
        key: PRORATE_NEW_EMPLOYEE_KEY,
        value: row.value,
    });
    return DEFAULT_PRORATE_NEW_EMPLOYEE;
}
