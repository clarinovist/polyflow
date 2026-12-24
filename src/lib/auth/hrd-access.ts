'use server';

/**
 * HRD access control helpers.
 *
 * Role mapping (plan §3.1 — Opsi A+C):
 * - ADMIN + HRD → pemutus: approve/create/finalize/void
 * - FINANCE + HRD → read-only + mark-paid (via matrix grant)
 *
 * Usage:
 *   const session = await requireHrdApprover();  // admin or hrd
 *   const session = await requireHrdFinance();    // admin, finance, or hrd
 */

import { auth } from '@/auth';
import { requireAuth } from '@/lib/tools/auth-checks';
import { hasAnyRole, hasRole } from '@/lib/auth/roles';
import { BusinessRuleError } from '@/lib/errors/errors';

/** ADMIN or HRD — for create/approve/finalize/void actions (kasbon, payslip, SP, leave approval). */
export async function requireHrdApprover() {
    const session = await requireAuth();
    if (!hasAnyRole(session.user, ['ADMIN', 'HRD'])) {
        throw new BusinessRuleError(
            'Unauthorized: Hanya admin atau HRD yang dapat melakukan aksi ini (approve/finalize/void).',
        );
    }
    return session;
}

/**
 * Hanya peran HRD (tambah kehadiran). ADMIN tanpa peran HRD ditolak, karena itu
 * memakai hasRole, bukan hasAnyRole yang selalu meloloskan ADMIN.
 */
export async function requireHrdOnly() {
    const session = await requireAuth();
    if (!hasRole(session.user, 'HRD')) {
        throw new BusinessRuleError('Hanya HRD yang dapat menambah kehadiran.');
    }
    return session;
}

/** ADMIN, FINANCE, or HRD — for read + mark-paid actions. */
export async function requireHrdFinance() {
    const session = await requireAuth();
    if (!hasAnyRole(session.user, ['ADMIN', 'FINANCE', 'HRD'])) {
        throw new BusinessRuleError(
            'Unauthorized: Akses HRD finance hanya untuk admin, finance, atau HRD.',
        );
    }
    return session;
}

/**
 * Read-only attendance overview (team trend + per-employee attendance rate):
 * ADMIN, FINANCE, HRD, and Kepala Pabrik (FACTORY_MANAGER, owner decision
 * 2026-12-04). Grants no payroll, loan, BPJS, or HRD write access.
 */
export async function requireAttendanceOverviewAccess() {
    const session = await requireAuth();
    if (
        !hasAnyRole(session.user, [
            'ADMIN',
            'FINANCE',
            'HRD',
            'FACTORY_MANAGER',
        ])
    ) {
        throw new BusinessRuleError(
            'Unauthorized: Ringkasan kehadiran hanya untuk admin, finance, HRD, atau kepala pabrik.',
        );
    }
    return session;
}

/** Non-throwing variant of requireHrdFinance — for redaction/filtering, not hard blocks. */
export async function hasHrdFinanceAccess(): Promise<boolean> {
    const session = await auth();
    if (!session?.user) return false;
    return hasAnyRole(session.user, ['ADMIN', 'FINANCE', 'HRD']);
}
