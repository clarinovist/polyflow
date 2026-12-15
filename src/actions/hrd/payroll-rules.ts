'use server';

/**
 * Aturan gaji mingguan yang dipilih HRD (lihat services/hrd/weekly-payroll-policy.ts).
 * Baca: ADMIN/FINANCE/HRD. Ubah: ADMIN/HRD. Validasi skema dan audit ada di service.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import {
    listAttendanceBonusCandidates,
    readWeeklyPayrollSettings,
} from '@/services/hrd/weekly-payroll-policy-reader';
import {
    replaceAttendanceBonusRecipients,
    saveWeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy-writer';

/** Layar yang hitungannya ikut berubah saat aturan atau penerima premi berubah. */
const AFFECTED_PATHS = [
    '/hrd/payroll',
    '/hrd/payroll/rules',
    '/hrd/payroll/slips',
    '/hrd/bpjs',
] as const;

function revalidateWeeklyPayrollPages(): void {
    AFFECTED_PATHS.forEach((path) => revalidatePath(path));
}

export const getWeeklyPayrollRules = withTenant(
    async function getWeeklyPayrollRules() {
        return safeAction(async () => {
            const session = await requireHrdFinance();
            const [settings, candidates] = await Promise.all([
                readWeeklyPayrollSettings(prisma),
                listAttendanceBonusCandidates(prisma),
            ]);
            return {
                policy: settings.policy,
                invalidSections: settings.invalidSections,
                lateGraceMinutes: settings.lateGraceMinutes,
                /** Semua karyawan aktif harian/borongan, penerima maupun bukan. */
                candidates,
                canEdit: hasAnyRole(session.user, ['ADMIN', 'HRD']),
            };
        });
    },
);

export const saveWeeklyPayrollRules = withTenant(
    async function saveWeeklyPayrollRules(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const policy = await saveWeeklyPayrollPolicy(
                prisma,
                input,
                session.user.id,
            );
            revalidateWeeklyPayrollPages();
            return { policy };
        });
    },
);

export const saveAttendanceBonusRecipients = withTenant(
    async function saveAttendanceBonusRecipients(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await replaceAttendanceBonusRecipients(
                prisma,
                input,
                session.user.id,
            );
            revalidateWeeklyPayrollPages();
            return result;
        });
    },
);
