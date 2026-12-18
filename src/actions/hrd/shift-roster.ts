'use server';

/**
 * Jadwal shift per periode (daftar karyawan per shift).
 * Baca: ADMIN/FINANCE/HRD. Pratinjau dan simpan: ADMIN/HRD. Validasi dan audit ada di service.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import {
    loadShiftRoster,
    parseShiftRosterPeriod,
    previewShiftRoster as previewShiftRosterService,
    saveShiftRoster,
} from '@/services/hrd/shift-roster-service';

/** Layar yang membaca shift karyawan. */
const AFFECTED_PATHS = ['/hrd/shifts', '/hrd/attendance'] as const;

export const getShiftRoster = withTenant(async function getShiftRoster(
    from: string,
    to: string,
) {
    return safeAction(async () => {
        const session = await requireHrdFinance();
        const period = parseShiftRosterPeriod(from, to);
        const roster = await loadShiftRoster(prisma, period.from, period.to);
        return {
            ...roster,
            canEdit: hasAnyRole(session.user, ['ADMIN', 'HRD']),
        };
    });
});

/**
 * Pratinjau simpan (read-only): jadwal periode lain yang akan dihapus/digeser.
 * Izin dan input sama dengan simpan; tidak menulis, tidak audit, tanpa revalidate.
 */
export const previewShiftRoster = withTenant(async function previewShiftRoster(
    input: unknown,
) {
    return safeAction(async () => {
        await requireHrdApprover();
        return previewShiftRosterService(prisma, input);
    });
});

export const saveShiftRosterAction = withTenant(
    async function saveShiftRosterAction(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await saveShiftRoster(
                prisma,
                input,
                session.user.id,
            );
            AFFECTED_PATHS.forEach((path) => revalidatePath(path));
            return result;
        });
    },
);
