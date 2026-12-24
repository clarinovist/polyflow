/**
 * Penyimpanan pengaturan "prorata karyawan baru". Perubahan ditulis bersama audit
 * log di dalam transaksi yang sama. Otorisasi (HRD/ADMIN) dilakukan pemanggil.
 */

import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    PRORATE_NEW_EMPLOYEE_KEY,
    readProrateNewEmployee,
} from './payroll-prorate-setting-reader';

export const PRORATE_NEW_EMPLOYEE_AUDIT_ACTION =
    'PAYROLL_PRORATE_NEW_EMPLOYEE_UPDATED';

const prorateNewEmployeeSchema = z.object({ isEnabled: z.boolean() });

export async function saveProrateNewEmployee(
    db: PrismaClient,
    input: unknown,
    userId: string,
): Promise<boolean> {
    const parsed = prorateNewEmployeeSchema.safeParse(input);
    if (!parsed.success) {
        throw new ValidationError(
            'Pengaturan prorata karyawan baru tidak valid',
        );
    }
    const { isEnabled } = parsed.data;
    const value = String(isEnabled);

    return db.$transaction(async (tx) => {
        const before = await readProrateNewEmployee(tx);
        await tx.appSetting.upsert({
            where: { key: PRORATE_NEW_EMPLOYEE_KEY },
            create: {
                key: PRORATE_NEW_EMPLOYEE_KEY,
                value,
                updatedBy: userId,
            },
            update: { value, updatedBy: userId },
        });
        await logActivity({
            userId,
            action: PRORATE_NEW_EMPLOYEE_AUDIT_ACTION,
            entityType: 'AppSetting',
            entityId: PRORATE_NEW_EMPLOYEE_KEY,
            details: `Prorata karyawan baru (gaji bulanan): ${isEnabled ? 'aktif' : 'nonaktif'}`,
            changes: { before, after: isEnabled },
            tx,
        });
        return isEnabled;
    });
}
