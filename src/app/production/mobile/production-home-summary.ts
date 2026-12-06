import type {
    ProductionMobilePendingApprovals,
    ProductionMobileSection,
} from '@/services/production/production-mobile-dashboard-service';

export const PULSE_SHIFT_HEADLINE = 'Pulse shift hari ini';
export const PRODUCTION_SAFE_HEADLINE = 'Lantai produksi aman';

type CountSection = ProductionMobileSection<{ count: number }>;

export interface ProductionHomeActionCounts {
    openDowntimeCount: number | null;
    pendingApprovalCount: number | null;
    criticalStockCount: number | null;
}

/** Sums AVAILABLE sections only; null when none of them is available. */
export function sumAvailableCounts(
    sections: readonly CountSection[],
): number | null {
    const counts = sections.flatMap((section) =>
        section.status === 'AVAILABLE' ? [section.data.count] : [],
    );
    if (counts.length === 0) return null;
    return counts.reduce((total, count) => total + count, 0);
}

/** Null when the viewer has no approval queue (approvals are absent for non-approvers). */
export function countPendingApprovals(
    approvals: ProductionMobilePendingApprovals | null | undefined,
): number | null {
    if (!approvals) return null;
    return sumAvailableCounts([
        approvals.maintenance,
        approvals.materialOrders,
    ]);
}

/** Headline counts only the inputs that are available; unavailable inputs are skipped, never zero. */
export function buildProductionHomeHeadline(
    counts: ProductionHomeActionCounts,
): string {
    const known = [
        counts.openDowntimeCount,
        counts.pendingApprovalCount,
        counts.criticalStockCount,
    ].filter((count): count is number => typeof count === 'number');
    if (known.length === 0) return PULSE_SHIFT_HEADLINE;
    const total = known.reduce((sum, count) => sum + count, 0);
    return total > 0 ? `${total} hal perlu tindakan` : PRODUCTION_SAFE_HEADLINE;
}
