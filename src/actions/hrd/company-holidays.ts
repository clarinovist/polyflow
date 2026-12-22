'use server';

/**
 * Libur perusahaan (lihat services/hrd/company-holiday-service.ts).
 * Baca: ADMIN/FINANCE/HRD. Catat, ubah, hapus: ADMIN/HRD.
 * Audit ditulis service di dalam transaksi.
 */

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { BusinessRuleError, safeAction } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { CompanyHolidayService } from '@/services/hrd/company-holiday-service';
import { parseCompanyHolidayInput } from '@/services/hrd/company-holiday-rules';

/** Layar yang angkanya ikut berubah saat libur dicatat/diubah. */
const AFFECTED_PATHS = [
    '/hrd/holidays',
    '/hrd/payroll',
    '/hrd/payroll/slips',
    '/my/gaji',
] as const;

function revalidateHolidayPages(): void {
    AFFECTED_PATHS.forEach((path) => revalidatePath(path));
}

function parseInput(input: unknown) {
    return parseCompanyHolidayInput(input, toBusinessDateString(new Date()));
}

function requireId(id: unknown): string {
    if (typeof id !== 'string' || id.trim() === '') {
        throw new BusinessRuleError('Libur tidak valid');
    }
    return id;
}

export const getCompanyHolidayOverview = withTenant(
    async function getCompanyHolidayOverview() {
        return safeAction(async () => {
            const session = await requireHrdFinance();
            const canEdit = hasAnyRole(session.user, ['ADMIN', 'HRD']);
            const [holidays, employees] = await Promise.all([
                CompanyHolidayService.list(prisma),
                canEdit
                    ? prisma.employee.findMany({
                          where: { status: 'ACTIVE' },
                          select: { id: true, code: true, name: true },
                          orderBy: { name: 'asc' },
                      })
                    : [],
            ]);
            return {
                holidays,
                employees,
                canEdit,
                today: toBusinessDateString(new Date()),
            };
        });
    },
);

export const createCompanyHoliday = withTenant(
    async function createCompanyHoliday(input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const created = await CompanyHolidayService.create(prisma, {
                input: parseInput(input),
                userId: session.user.id,
            });
            revalidateHolidayPages();
            return created;
        });
    },
);

export const updateCompanyHoliday = withTenant(
    async function updateCompanyHoliday(id: string, input: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const updated = await CompanyHolidayService.update(prisma, {
                id: requireId(id),
                input: parseInput(input),
                userId: session.user.id,
            });
            revalidateHolidayPages();
            return updated;
        });
    },
);

export const deleteCompanyHoliday = withTenant(
    async function deleteCompanyHoliday(id: string) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const removed = await CompanyHolidayService.remove(prisma, {
                id: requireId(id),
                userId: session.user.id,
            });
            revalidateHolidayPages();
            return removed;
        });
    },
);
