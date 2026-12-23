'use server';

/**
 * Hitung ulang upah borongan yang sudah tercatat (halaman Tarif Borongan).
 * Pratinjau dan terapkan: ADMIN/HRD. Validasi dan audit ada di service.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction } from '@/lib/errors/errors';
import { requireHrdApprover } from '@/lib/auth/hrd-access';
import {
    applyPieceRecalculation,
    previewPieceRecalculation,
} from '@/services/hrd/piece-recalculation-service';

/** Layar yang membaca upah borongan. */
const AFFECTED_PATHS = [
    '/hrd/payroll',
    '/hrd/payroll/slips',
    '/my',
    '/my/produksi',
] as const;
/** Rute dinamis: profil karyawan (tab produksi/gaji) dan halaman gajinya. */
const EMPLOYEE_PAGES = [
    '/dashboard/employees/[id]',
    '/dashboard/employees/[id]/payroll',
] as const;

/** Hanya membaca: tidak menulis, tidak audit, tanpa revalidate. */
export const previewPieceRecalculationAction = withTenant(
    async function previewPieceRecalculationAction(input: unknown) {
        return safeAction(async () => {
            await requireHrdApprover();
            return previewPieceRecalculation(prisma, input);
        });
    },
);

export const applyPieceRecalculationAction = withTenant(
    async function applyPieceRecalculationAction(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await applyPieceRecalculation(
                prisma,
                input,
                session.user.id,
            );
            AFFECTED_PATHS.forEach((path) => revalidatePath(path));
            EMPLOYEE_PAGES.forEach((path) => revalidatePath(path, 'page'));
            return result;
        });
    },
);
