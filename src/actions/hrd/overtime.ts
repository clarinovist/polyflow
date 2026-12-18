'use server';

/**
 * Lembur karyawan (lihat services/hrd/overtime-request-service.ts).
 * Baca: ADMIN/FINANCE/HRD. Catat, setujui, tolak, batalkan: ADMIN/HRD.
 * Audit ditulis service di dalam transaksi.
 */

import type { OvertimeRequestStatus } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { BusinessRuleError, safeAction } from '@/lib/errors/errors';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { hasAnyRole } from '@/lib/auth/roles';
import { toBusinessDateString } from '@/lib/utils/timezone';
import {
    OvertimeRequestService,
    type OvertimeDecision,
    type OvertimeStatusCounts,
} from '@/services/hrd/overtime-request-service';
import {
    OVERTIME_DATE_WINDOW,
    parseOvertimeInput,
    shiftDate,
} from '@/services/hrd/overtime-request-rules';
import { readWeeklyPayrollPolicy } from '@/services/hrd/weekly-payroll-policy-reader';

/** Layar yang angkanya ikut berubah saat lembur disetujui/dibatalkan. */
const AFFECTED_PATHS = [
    '/hrd/overtime',
    '/hrd/payroll',
    '/hrd/payroll/slips',
] as const;

const STATUSES: readonly OvertimeRequestStatus[] = [
    'PENDING',
    'APPROVED',
    'REJECTED',
    'CANCELLED',
];
const DECISIONS: readonly OvertimeDecision[] = ['APPROVE', 'REJECT'];
const ALL_FILTER = 'ALL';

type OvertimeFilter = OvertimeRequestStatus | typeof ALL_FILTER;

function revalidateOvertimePages(): void {
    AFFECTED_PATHS.forEach((path) => revalidatePath(path));
}

function parseStatus(value: unknown): OvertimeRequestStatus | undefined {
    return STATUSES.find((status) => status === value);
}

/**
 * Filter yang dipakai halaman: pilihan eksplisit (termasuk 'ALL'), atau bila
 * tidak ada pilihan, "Menunggu" selama masih ada yang perlu diputuskan.
 */
function resolveFilter(
    requested: unknown,
    counts: OvertimeStatusCounts,
): OvertimeFilter {
    if (requested === ALL_FILTER) return ALL_FILTER;
    const parsed = parseStatus(requested);
    if (parsed) return parsed;
    return counts.PENDING > 0 ? 'PENDING' : ALL_FILTER;
}

function requireId(id: unknown): string {
    if (typeof id !== 'string' || id.trim() === '') {
        throw new BusinessRuleError('Pengajuan lembur tidak valid');
    }
    return id;
}

function optionalNote(notes: unknown): string | undefined {
    return typeof notes === 'string' ? notes : undefined;
}

export const getOvertimeOverview = withTenant(
    async function getOvertimeOverview(status?: string) {
        return safeAction(async () => {
            const session = await requireHrdFinance();
            const today = toBusinessDateString(new Date());
            const from = shiftDate(
                today,
                -OVERTIME_DATE_WINDOW.HRD.daysBack * 2,
            );
            const [counts, parsed, employees] = await Promise.all([
                OvertimeRequestService.countByStatus(prisma, { from }),
                readWeeklyPayrollPolicy(prisma),
                prisma.employee.findMany({
                    where: { status: 'ACTIVE' },
                    select: { id: true, code: true, name: true },
                    orderBy: { code: 'asc' },
                }),
            ]);
            const activeFilter = resolveFilter(status, counts);
            const requests = await OvertimeRequestService.list(prisma, {
                status: activeFilter === ALL_FILTER ? undefined : activeFilter,
                from,
                policy: parsed.policy,
            });
            return {
                requests,
                employees,
                today,
                counts,
                activeFilter,
                overtimeSource: parsed.policy.overtime.source,
                manualOvertimeBasis: parsed.policy.overtime.manualBasis,
                canEdit: hasAnyRole(session.user, ['ADMIN', 'HRD']),
            };
        });
    },
);

export const recordOvertime = withTenant(async function recordOvertime(
    employeeId: string,
    input: unknown,
) {
    return safeAction(async () => {
        const session = await requireHrdApprover();
        const created = await OvertimeRequestService.create(prisma, {
            employeeId: requireId(employeeId),
            input: parseOvertimeInput(input),
            source: 'HRD',
            actorUserId: session.user.id,
        });
        revalidateOvertimePages();
        return { id: created.id };
    });
});

export const reviewOvertimeRequest = withTenant(
    async function reviewOvertimeRequest(
        id: string,
        decision: string,
        notes?: string,
    ) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const valid = DECISIONS.find((d) => d === decision);
            if (!valid) throw new BusinessRuleError('Keputusan tidak valid');
            const result = await OvertimeRequestService.review(prisma, {
                id: requireId(id),
                decision: valid,
                notes: optionalNote(notes),
                userId: session.user.id,
            });
            revalidateOvertimePages();
            return result;
        });
    },
);

export const cancelOvertimeRequest = withTenant(
    async function cancelOvertimeRequest(id: string, notes?: string) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            const result = await OvertimeRequestService.cancel(prisma, {
                id: requireId(id),
                notes: optionalNote(notes),
                userId: session.user.id,
            });
            revalidateOvertimePages();
            return result;
        });
    },
);
