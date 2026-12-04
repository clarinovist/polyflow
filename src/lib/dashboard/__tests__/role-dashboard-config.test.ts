import { describe, expect, it } from 'vitest';
import type { ExecutiveStats } from '@/services/dashboard/executive-stats-service';
import {
    buildExecutiveAttention,
    buildKpis,
    buildQuickActions,
    canAccessResource,
    canSeeExecutiveChart,
    encouragementForDate,
    getDashboardPresentation,
    getPortalCta,
    greetingForHour,
    isOpsPortalRole,
    roleDisplayName,
} from '../role-dashboard-config';

const baseStats: ExecutiveStats = {
    generatedAt: '2026-10-09T08:00:00.000Z',
    sections: {
        sales: 'AVAILABLE',
        purchasing: 'AVAILABLE',
        production: 'AVAILABLE',
        inventory: 'AVAILABLE',
        finance: 'AVAILABLE',
    },
    sales: {
        mtdRevenue: 100_000_000,
        activeOrders: 5,
        pendingInvoices: 3,
        overdueReceivables: 15_000_000,
        invoicesDueThisWeek: 2,
        trend: 10,
        revenueTrendChart: [
            { month: '2026-01', revenue: 1 },
            { month: '2026-02', revenue: 2 },
        ],
    },
    purchasing: {
        mtdSpending: 40_000_000,
        pendingPOs: 2,
        overduePayables: 8_000_000,
        trend: -5,
    },
    production: {
        activeJobs: 4,
        delayedJobs: 1,
        completionRate: 80,
        totalScrap: null,
        scrapStatus: 'NOT_CONFIGURED',
        downtimeHours: 3,
        runningMachines: 2,
        totalMachines: 5,
        trend: 0,
    },
    inventory: {
        totalValue: null,
        valuationStatus: 'NOT_CONFIGURED',
        lowStockCount: 7,
        totalItems: 120,
        trend: 0,
    },
    finance: {
        mtdRevenue: 100_000_000,
        revenueTrend: 10,
        mtdNetIncome: 25_000_000,
        netIncomeTrend: 25,
        mtdSpending: 40_000_000,
        spendingTrend: -5,
        cashBalance: 75_000_000,
        cashAsOfDate: '2026-10-09',
        pendingInvoices: 3,
        overdueReceivables: 15_000_000,
        overdueReceivablesCount: 2,
        overduePayables: 8_000_000,
        overduePayablesCount: 1,
        invoicesDueThisWeek: 2,
        revenueTrendChart: [
            { month: '2026-01', revenue: 1 },
            { month: '2026-02', revenue: 2 },
        ],
        grossProfitTrendChart: [
            { month: '2026-01', grossProfit: 1 },
            { month: '2026-02', grossProfit: 2 },
        ],
    },
};

function kpi(role: string, id: string, stats = baseStats) {
    return buildKpis(role, stats).find((item) => item.id === id);
}

describe('role-dashboard-config', () => {
    it('marks warehouse/production as ops portal roles', () => {
        expect(isOpsPortalRole('WAREHOUSE')).toBe(true);
        expect(isOpsPortalRole('PRODUCTION')).toBe(true);
        expect(isOpsPortalRole('FINANCE')).toBe(false);
        expect(getPortalCta('WAREHOUSE')).toMatchObject({
            href: '/warehouse',
            resourceHint: '/warehouse',
        });
        expect(getPortalCta('PRODUCTION')).toMatchObject({
            href: '/production',
            resourceHint: '/production',
        });
        expect(getPortalCta('ADMIN')).toBeNull();
    });

    it('shows executive chart only for admin and finance', () => {
        expect(canSeeExecutiveChart('ADMIN')).toBe(true);
        expect(canSeeExecutiveChart('FINANCE')).toBe(true);
        expect(canSeeExecutiveChart('SALES')).toBe(false);
        expect(canSeeExecutiveChart('WAREHOUSE')).toBe(false);
    });

    it('deep-links actionable KPIs into the specific filtered queue', () => {
        expect(kpi('FINANCE', 'overdueAr')?.href).toBe(
            '/finance/invoices/sales?overdue=true',
        );
        expect(kpi('FINANCE', 'overdueAp')?.href).toBe(
            '/finance/invoices/purchase?overdue=true',
        );
        expect(kpi('WAREHOUSE', 'lowStock')?.href).toBe(
            '/warehouse/inventory?lowStock=true',
        );
        expect(kpi('PROCUREMENT', 'pendingPo')?.href).toBe(
            '/purchasing/orders?status=DRAFT,SENT',
        );
        expect(kpi('SALES', 'activeOrders')).toMatchObject({
            title: 'Pesanan Aktif',
            href: '/sales/orders?status=CONFIRMED,IN_PRODUCTION,READY_TO_SHIP,SHIPPED',
            resourceHint: '/sales/orders',
        });
        expect(kpi('PRODUCTION', 'activeJobs')).toMatchObject({
            href: '/production/orders?late=1',
            resourceHint: '/production/orders',
        });
    });

    it('does not style non-actionable or empty queue metrics as links', () => {
        expect(kpi('ADMIN', 'revenue')).toMatchObject({
            targetState: 'NOT_CONFIGURED',
            href: '/finance/reports/income-statement',
            resourceHint: '/finance/reports/income-statement',
        });
        expect(kpi('ADMIN', 'netIncome')).toMatchObject({
            href: '/finance/reports/income-statement',
        });
        expect(kpi('ADMIN', 'cashBalance')).toMatchObject({
            href: '/finance/reports/balance-sheet',
        });
        expect(kpi('ADMIN', 'productionCompletion')?.href).toBeUndefined();

        const emptyStats: ExecutiveStats = {
            ...baseStats,
            production: baseStats.production
                ? { ...baseStats.production, delayedJobs: 0 }
                : null,
            inventory: baseStats.inventory
                ? { ...baseStats.inventory, lowStockCount: 0 }
                : null,
            sales: baseStats.sales
                ? {
                      ...baseStats.sales,
                      activeOrders: 0,
                      overdueReceivables: 0,
                      invoicesDueThisWeek: 0,
                  }
                : null,
            purchasing: baseStats.purchasing
                ? {
                      ...baseStats.purchasing,
                      pendingPOs: 0,
                      overduePayables: 0,
                  }
                : null,
            finance: baseStats.finance
                ? {
                      ...baseStats.finance,
                      overdueReceivables: 0,
                      overduePayables: 0,
                      invoicesDueThisWeek: 0,
                  }
                : null,
        };
        expect(kpi('FINANCE', 'overdueAr', emptyStats)?.href).toBeUndefined();
        expect(kpi('FINANCE', 'overdueAp', emptyStats)?.href).toBeUndefined();
        expect(kpi('WAREHOUSE', 'lowStock', emptyStats)?.href).toBeUndefined();
        expect(kpi('PROCUREMENT', 'pendingPo', emptyStats)?.href).toBeUndefined();
        expect(kpi('PLANNING', 'activeJobs', emptyStats)?.href).toBeUndefined();
        expect(kpi('SALES', 'activeOrders', emptyStats)?.href).toBeUndefined();
    });

    it('separates machine utilization from document-based completion semantics', () => {
        const production = buildKpis('PRODUCTION', baseStats);
        const machines = production.find((item) => item.id === 'machines');
        const productionCompletion = production.find(
            (item) => item.id === 'productionCompletion',
        );

        expect(machines).toMatchObject({
            title: 'Mesin Berjalan Saat Ini',
            value: '2 dari 5 mesin aktif',
            subtitle: 'Kondisi saat dashboard diperbarui',
            trendValue: 'Saat ini',
        });
        expect(machines?.progressValue).toBeUndefined();
        expect(machines?.subtitle).not.toContain('Yield');
        expect(productionCompletion).toMatchObject({
            title: 'Penyelesaian SPK',
            value: '80.0%',
            subtitle: 'SPK selesai dari seluruh SPK bulan berjalan',
            trendValue: 'Berdasarkan jumlah dokumen SPK, bukan jumlah barang',
            progressValue: 80,
        });
        expect(production.some((item) => /yield/i.test(item.title))).toBe(false);
    });

    it('does not publish inventory valuation before the cost-basis decision gate', () => {
        expect(kpi('WAREHOUSE', 'inventory')).toMatchObject({
            title: 'Valuasi Stok',
            value: 'Belum dikonfigurasi',
            trendValue: 'Belum disiapkan',
            href: '/warehouse/analytics',
        });
        expect(kpi('SALES', 'inventory')?.value).not.toContain('Rp');
    });

    it('states trend direction and comparison period explicitly', () => {
        expect(kpi('ADMIN', 'revenue')?.trendValue).toBe(
            'Naik 10.0% dibanding bulan lalu',
        );
        expect(kpi('ADMIN', 'netIncome')?.trendValue).toBe(
            'Naik 25.0% dibanding bulan lalu',
        );

        const flatStats: ExecutiveStats = {
            ...baseStats,
            sales: baseStats.sales
                ? { ...baseStats.sales, trend: 0 }
                : null,
            finance: baseStats.finance
                ? { ...baseStats.finance, revenueTrend: 0 }
                : null,
        };
        expect(kpi('ADMIN', 'revenue', flatStats)?.trendValue).toBe(
            'Tetap 0.0% dibanding bulan lalu',
        );

        const noComparisonStats: ExecutiveStats = {
            ...baseStats,
            sales: baseStats.sales
                ? { ...baseStats.sales, trend: undefined }
                : null,
            finance: baseStats.finance
                ? { ...baseStats.finance, revenueTrend: undefined }
                : null,
        };
        expect(kpi('ADMIN', 'revenue', noComparisonStats)?.trendValue).toBe(
            'Belum ada data pembanding bulan lalu',
        );
    });

    it('builds deterministic cross-domain attention without adding unlike units', () => {
        expect(buildExecutiveAttention('ADMIN', baseStats)).toEqual([
            expect.objectContaining({
                id: 'overdueAr',
                severity: 'URGENT',
                value: expect.stringContaining('15.000.000'),
            }),
            expect.objectContaining({ id: 'overdueAp', severity: 'URGENT' }),
            expect.objectContaining({ id: 'lowStock', value: '7' }),
            expect.objectContaining({ id: 'delayedProduction', value: '1' }),
            expect.objectContaining({ id: 'pendingPo', value: '2' }),
        ]);
        expect(
            buildExecutiveAttention('PRODUCTION', baseStats).map(
                (item) => item.id,
            ),
        ).toEqual(['lowStock', 'delayedProduction']);
    });

    it('adds the simulator shortcut only after the server visibility gate passes', () => {
        expect(
            buildQuickActions('ADMIN').some(
                (item) => item.href === '/production/costing/simulator',
            ),
        ).toBe(false);
        expect(
            buildQuickActions('FINANCE', true),
        ).toContainEqual(
            expect.objectContaining({
                href: '/production/costing/simulator',
                label: 'Simulator HPP',
                resourceHint: '/production/costing/simulator',
            }),
        );
    });

    it('returns role-specific permission-filterable task shortcuts', () => {
        expect(
            buildQuickActions('FINANCE').some((item) =>
                item.href.includes('/finance'),
            ),
        ).toBe(true);
        expect(
            buildQuickActions('SALES').some((item) =>
                item.href.includes('/sales'),
            ),
        ).toBe(true);
        expect(
            buildQuickActions('FINANCE').every((item) => item.resourceHint),
        ).toBe(true);
    });

    it('checks hierarchical permissions asymmetrically and preserves mobile aliases', () => {
        expect(canAccessResource('ALL', '/finance')).toBe(true);
        expect(canAccessResource(['/sales'], '/sales/orders')).toBe(true);
        expect(canAccessResource(['/sales/orders'], '/sales')).toBe(false);
        expect(
            canAccessResource(['/sales/orders'], '/sales/orders/create'),
        ).toBe(true);
        expect(
            canAccessResource(['/sales/orders/create'], '/sales/orders'),
        ).toBe(false);
        expect(
            canAccessResource(['/sales/orders'], '/sales/invoices'),
        ).toBe(false);
        expect(canAccessResource(['/sales'], '/finance')).toBe(false);

        expect(canAccessResource(['/sales/mobile'], '/field/sales')).toBe(true);
        expect(canAccessResource(['/field/sales'], '/sales/mobile')).toBe(true);
        expect(
            canAccessResource(
                ['/sales/mobile/orders'],
                '/field/sales/orders/create',
            ),
        ).toBe(true);
        expect(
            canAccessResource(
                ['/field/sales/orders'],
                '/sales/mobile/customers',
            ),
        ).toBe(false);
        expect(
            canAccessResource(['/field/sales/orders'], '/field/sales'),
        ).toBe(false);
    });

    it('links create tasks to their actual destinations with exact resource hints', () => {
        expect(
            buildQuickActions('SALES').find((item) => item.label === 'SO Baru'),
        ).toMatchObject({
            href: '/sales/orders/create',
            resourceHint: '/sales/orders/create',
        });
        expect(
            buildQuickActions('PROCUREMENT').find(
                (item) => item.label === 'PO Baru',
            ),
        ).toMatchObject({
            href: '/purchasing/orders/create',
            resourceHint: '/purchasing/orders/create',
        });
    });

    it('uses the exact CTA destination as every shortcut resource hint', () => {
        for (const role of [
            'ADMIN',
            'FINANCE',
            'SALES',
            'PROCUREMENT',
            'PLANNING',
            'WAREHOUSE',
            'PRODUCTION',
            'HRD',
        ]) {
            for (const action of buildQuickActions(role)) {
                expect(action.resourceHint).toBe(action.href);
            }
        }
    });

    it('labels the active SPK population truthfully and localizes KPI terms', () => {
        expect(kpi('PRODUCTION', 'activeJobs')).toMatchObject({
            title: 'SPK Dirilis/Berjalan',
            value: '4',
            trendValue: 'Ada keterlambatan',
        });
        expect(kpi('PROCUREMENT', 'pendingPo')?.subtitle).toBe(
            'Rp 40.000.000 pengeluaran bulan berjalan',
        );
        expect(kpi('PRODUCTION', 'downtime')).toMatchObject({
            title: 'Waktu Henti',
            subtitle: 'Durasi waktu henti mesin bulan berjalan',
            trendValue: 'Perlu pemantauan',
        });

        const onScheduleStats: ExecutiveStats = {
            ...baseStats,
            production: baseStats.production
                ? {
                      ...baseStats.production,
                      delayedJobs: 0,
                      totalScrap: null,
                      scrapStatus: 'NOT_CONFIGURED',
                  }
                : null,
        };
        expect(kpi('PRODUCTION', 'activeJobs', onScheduleStats)).toMatchObject({
            trendValue: 'Sesuai jadwal',
            resourceHint: '/production/orders',
        });
        expect(
            kpi('PRODUCTION', 'activeJobs', onScheduleStats)?.href,
        ).toBeUndefined();
        expect(
            kpi('PRODUCTION', 'downtime', onScheduleStats)?.trendValue,
        ).toBe('Perlu pemantauan');
    });

    it('maps role display names and hours to greetings', () => {
        expect(roleDisplayName('WAREHOUSE')).toBe('Gudang');
        expect(roleDisplayName('FINANCE')).toBe('Finance');
        expect(greetingForHour(8)).toBe('Selamat pagi');
        expect(greetingForHour(12)).toBe('Selamat siang');
        expect(greetingForHour(16)).toBe('Selamat sore');
        expect(greetingForHour(21)).toBe('Selamat malam');
    });

    it('returns stable daily encouragement that can change across days', () => {
        const morningA = encouragementForDate(new Date(2026, 6, 26, 9, 0, 0));
        const morningB = encouragementForDate(new Date(2026, 6, 26, 9, 30, 0));
        const nextDay = encouragementForDate(new Date(2026, 6, 27, 9, 0, 0));
        const evening = encouragementForDate(new Date(2026, 6, 26, 17, 0, 0));

        expect(morningA.length).toBeGreaterThan(10);
        expect(morningA).toBe(morningB);
        expect(nextDay).not.toBe(morningA);
        expect(evening).not.toBe(morningA);
    });

    it('creates the refresh timestamp in the business timezone', () => {
        expect(
            getDashboardPresentation(new Date('2026-09-12T14:00:00.000Z')),
        ).toMatchObject({
            currentDate: 'Sabtu, 12 September 2026',
            greeting: 'Selamat malam',
            lastUpdated: '21.00 WIB',
        });
    });

    describe('kepala pabrik (FACTORY_MANAGER)', () => {
        it('treats the role as an ops portal with ops-only KPIs', () => {
            expect(isOpsPortalRole('FACTORY_MANAGER')).toBe(true);
            expect(getPortalCta('FACTORY_MANAGER')).toMatchObject({
                href: '/production/daily',
                resourceHint: '/production/daily',
            });
            expect(roleDisplayName('FACTORY_MANAGER')).toBe('Kepala Pabrik');
            expect(canSeeExecutiveChart('FACTORY_MANAGER')).toBe(false);

            const ids = buildKpis('FACTORY_MANAGER', baseStats).map(
                (item) => item.id,
            );
            expect(ids).toContain('activeJobs');
            expect(ids).toContain('machines');
            for (const forbidden of [
                'revenue',
                'netIncome',
                'cashBalance',
                'spending',
                'overdueAr',
                'overdueAp',
            ]) {
                expect(ids).not.toContain(forbidden);
            }
        });

        it('never offers a create-purchase-order shortcut to a factory manager', () => {
            const hrefs = buildQuickActions('FACTORY_MANAGER').map((a) => a.href);
            expect(hrefs).not.toContain('/purchasing/orders/create');
        });

        it('keeps every shortcut inside the granted read-only scope', () => {
            const actions = buildQuickActions('FACTORY_MANAGER');
            expect(actions.length).toBeGreaterThan(0);
            for (const action of actions) {
                expect(action.resourceHint).toBe(action.href);
                expect(action.resourceHint?.startsWith('/production/')).toBe(
                    true,
                );
            }
        });
    });
});
