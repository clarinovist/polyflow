'use server';

/**
 * Potongan kasbon di gaji mingguan. Baca: ADMIN/FINANCE/HRD. Catat: ADMIN/HRD.
 * Validasi, penjagaan saldo, dan audit ada di services/hrd/weekly-loan-deduction-writer.ts.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import { countActiveLoansOfInactiveEmployees } from '@/services/hrd/weekly-loan-deduction-reader';
import { saveWeeklyLoanDeductions } from '@/services/hrd/weekly-loan-deduction-writer';

/** Layar yang menampilkan potongan atau sisa kasbon. */
const AFFECTED_PATHS = [
    '/hrd/payroll',
    '/hrd/payroll/slips',
    '/hrd/loans',
    '/my',
    '/my/gaji',
] as const;

export const getWeeklyLoanDeductionAccess = withTenant(
    async function getWeeklyLoanDeductionAccess() {
        return safeAction(async () => {
            const session = await requireHrdFinance();
            return {
                canEdit: hasAnyRole(session.user, ['ADMIN', 'HRD']),
                inactiveLoanCount:
                    await countActiveLoansOfInactiveEmployees(prisma),
            };
        });
    },
);

export const recordWeeklyLoanDeductions = withTenant(
    async function recordWeeklyLoanDeductions(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await saveWeeklyLoanDeductions(
                prisma,
                input,
                session.user.id,
            );
            AFFECTED_PATHS.forEach((path) => revalidatePath(path));
            return result;
        });
    },
);
