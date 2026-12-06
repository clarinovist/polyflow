import { describe, expect, it } from 'vitest';
import {
    buildProductionHomeHeadline,
    countPendingApprovals,
    sumAvailableCounts,
} from '../production-home-summary';

describe('buildProductionHomeHeadline', () => {
    it('counts downtime, pending approvals and critical stock into one action total', () => {
        // Arrange
        const counts = { openDowntimeCount: 1, pendingApprovalCount: 3, criticalStockCount: 1 };

        // Act
        const headline = buildProductionHomeHeadline(counts);

        // Assert
        expect(headline).toBe('5 hal perlu tindakan');
    });

    it('says the floor is safe when every available input is zero', () => {
        const headline = buildProductionHomeHeadline({
            openDowntimeCount: 0,
            pendingApprovalCount: 0,
            criticalStockCount: 0,
        });

        expect(headline).toBe('Lantai produksi aman');
    });

    it('falls back to the shift pulse heading when no input is available', () => {
        const headline = buildProductionHomeHeadline({
            openDowntimeCount: null,
            pendingApprovalCount: null,
            criticalStockCount: null,
        });

        expect(headline).toBe('Pulse shift hari ini');
    });

    it('skips unavailable inputs instead of counting them as zero', () => {
        const headline = buildProductionHomeHeadline({
            openDowntimeCount: null,
            pendingApprovalCount: 2,
            criticalStockCount: null,
        });

        expect(headline).toBe('2 hal perlu tindakan');
    });

    it('reports safe when only zero-valued inputs are available', () => {
        const headline = buildProductionHomeHeadline({
            openDowntimeCount: 0,
            pendingApprovalCount: null,
            criticalStockCount: null,
        });

        expect(headline).toBe('Lantai produksi aman');
    });
});

describe('countPendingApprovals', () => {
    it('returns null when the viewer has no approval queue', () => {
        expect(countPendingApprovals(undefined)).toBeNull();
        expect(countPendingApprovals(null)).toBeNull();
    });

    it('sums both approval sections when both are available', () => {
        const approvals = {
            maintenance: { status: 'AVAILABLE' as const, data: { count: 3 } },
            materialOrders: { status: 'AVAILABLE' as const, data: { count: 2 } },
            links: { maintenance: null, materialOrders: null },
        };

        expect(countPendingApprovals(approvals)).toBe(5);
    });

    it('skips an unavailable approval section rather than counting it as zero', () => {
        const approvals = {
            maintenance: { status: 'UNAVAILABLE' as const, data: null },
            materialOrders: { status: 'AVAILABLE' as const, data: { count: 2 } },
            links: { maintenance: null, materialOrders: null },
        };

        expect(countPendingApprovals(approvals)).toBe(2);
    });

    it('returns null when every approval section is unavailable', () => {
        const approvals = {
            maintenance: { status: 'NOT_CONFIGURED' as const, data: null },
            materialOrders: { status: 'UNAVAILABLE' as const, data: null },
            links: { maintenance: null, materialOrders: null },
        };

        expect(countPendingApprovals(approvals)).toBeNull();
    });
});

describe('sumAvailableCounts', () => {
    it('returns null for an empty list of sections', () => {
        expect(sumAvailableCounts([])).toBeNull();
    });
});
