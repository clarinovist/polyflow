'use server';

/**
 * Tambah kehadiran yang terlewat (halaman Rekap Kehadiran). Hanya ADMIN/HRD.
 * Validasi dan audit ada di service.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction } from '@/lib/errors/errors';
import { requireHrdApprover } from '@/lib/auth/hrd-access';
import {
    addAttendance,
    listAttendanceEntryOptions,
} from '@/services/hrd/attendance-entry-service';

/** Layar yang membaca kehadiran dan upahnya. */
const AFFECTED_PATHS = [
    '/hrd/attendance',
    '/hrd/payroll',
    '/hrd/payroll/slips',
    '/my',
] as const;

export const addAttendanceAction = withTenant(
    async function addAttendanceAction(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await addAttendance(prisma, input, session.user.id);
            AFFECTED_PATHS.forEach((path) => revalidatePath(path));
            return result;
        });
    },
);

export const getAttendanceEntryOptions = withTenant(
    async function getAttendanceEntryOptions(workDate: string) {
        return safeAction(async () => {
            await requireHrdApprover();
            return listAttendanceEntryOptions(prisma, workDate);
        });
    },
);
