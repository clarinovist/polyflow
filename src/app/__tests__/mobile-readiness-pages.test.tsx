// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductionHome from '../production/mobile/page';
import ProductionInsights from '../production/mobile/insights/page';
import ProductionTasks from '../production/mobile/tasks/page';
import FinanceHome from '../finance/mobile/page';
import FinanceInsights from '../finance/mobile/insights/page';
import FinanceTasks from '../finance/mobile/tasks/page';
import HrdHome from '../hrd/mobile/page';
import HrdInsights from '../hrd/mobile/insights/page';
import HrdTasks from '../hrd/mobile/tasks/page';
import PurchasingHome from '../purchasing/mobile/page';
import PurchasingInsights from '../purchasing/mobile/insights/page';
import PurchasingTasks from '../purchasing/mobile/tasks/page';
import StockPage from '../field/sales/stock/page';
import SalesHome from '../field/sales/page';
import OrdersPage from '../field/sales/orders/page';
import ReceivablesPage from '../field/sales/receivables/page';
import SelectorPage from '../mobile/page';
import { getAvailableMobilePortals } from '@/lib/mobile/mobile-portal-decision';
import { HrdAttendanceClient } from '../hrd/mobile/attendance/attendance-client';
import WarehouseHome from '../warehouse/mobile/page';
const m = vi.hoisted(() => ({ production: vi.fn(), spkList: vi.fn(), exec: vi.fn(), finance: vi.fn(), hrd: vi.fn(), health: vi.fn(), purchasing: vi.fn(), pipeline: vi.fn(), customers: vi.fn(), compliance: vi.fn(), routePlan: vi.fn(), products: vi.fn(), locations: vi.fn(), orders: vi.fn(), receivables: vi.fn(), portals: vi.fn(), warehouse: vi.fn(), refresh: vi.fn(), push: vi.fn(), redirect: vi.fn(), auth: vi.fn() }));
vi.mock('@/actions/production/mobile-supervisor', () => ({ getProductionSupervisorOverview: m.production, getMobileSupervisorSpkList: m.spkList, getFactoryManagerExecutiveOverview: m.exec }));
vi.mock('@/actions/production/alert-threshold-settings', () => ({ getProductionAlertThresholdsForPage: async () => ({ success: false }) }));
vi.mock('@/actions/finance/mobile-dashboard', () => ({ getFinanceMobileOverview: m.finance }));
vi.mock('@/actions/hrd/mobile-dashboard', () => ({ getHrdMobileOverview: m.hrd, getHrdMobileHealth: m.health }));
vi.mock('@/actions/purchasing/mobile-dashboard', () => ({ getPurchasingMobileOverview: m.purchasing }));
vi.mock('@/actions/inventory/inventory', () => ({ getProductVariants: m.products, getLocations: m.locations }));
vi.mock('@/actions/dashboard/warehouse-mobile-dashboard', () => ({ getWarehouseMobileDashboard: m.warehouse }));
vi.mock('@/lib/core/tenant', () => ({
    withTenantPage: (fn: unknown) => fn,
    withTenant: (fn: unknown) => fn,
}));
vi.mock('@/actions/sales/field-actions', () => ({
    getMyFieldPipelineStats: m.pipeline,
    getMyFieldReceivables: m.receivables,
    getMyFieldCustomers: m.customers,
    getMyFieldComplianceStats: m.compliance,
    getMyFieldSalesOrders: m.orders,
}));
vi.mock('@/actions/sales/route-plans', () => ({ getTodayRoutePlan: m.routePlan }));
vi.mock('@/actions/settings/mobile-portals', () => ({ getMyMobilePortals: m.portals }));
vi.mock('@/auth', () => ({ auth: m.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: m.refresh, push: m.push }), redirect: m.redirect }));
vi.mock('@/components/layout/mobile-account-menu-server', () => ({ MobileAccountMenuServer: () => null }));
vi.mock('@/components/ui/barcode-scanner', () => ({ BarcodeScanner: () => null }));
vi.mock('@/components/sales/mobile/VisitSyncBanner', () => ({ VisitSyncBanner: () => null }));
vi.mock('@/components/hrd/dashboard/HrdAttendanceOverview', () => ({
    HrdAttendanceOverview: ({ showRecapLink }: { showRecapLink?: boolean }) => (
        <div data-testid="attendance-overview" data-recap-link={String(showRecapLink)} />
    ),
}));
vi.mock('@/components/production/factory-monitor/FactoryMonitorTrends', () => ({
    FactoryMonitorTrends: () => <div data-testid="factory-monitor-trends" />,
}));
vi.mock('@/components/production/factory-monitor/FactoryCostTrends', () => ({
    FactoryCostTrends: () => <div data-testid="factory-cost-trends" />,
}));
vi.mock('@/components/field/RouteTodaySection', () => ({ RouteTodaySection: () => null }));
vi.mock('@/components/field/PipelineSummaryCard', () => ({ PipelineSummaryCard: () => null }));
vi.mock('@/components/field/FollowUpTodaySection', () => ({ FollowUpTodaySection: () => null }));
vi.mock('../field/sales/orders/OrderListClient', () => ({ OrderListClient: () => <p>Orders</p> }));
vi.mock('../field/sales/receivables/ReceivablesListClient', () => ({ ReceivablesListClient: () => <p>Receivables</p> }));
afterEach(cleanup);
beforeEach(() => {
    vi.resetAllMocks();
    for (const fn of [m.production, m.exec, m.finance, m.hrd, m.health, m.purchasing, m.pipeline, m.customers, m.compliance, m.routePlan, m.products, m.locations, m.orders, m.receivables, m.portals, m.warehouse]) fn.mockResolvedValue({ success: false });
    m.auth.mockResolvedValue({ user: { id: 'synthetic', role: 'FINANCE' } });
});
describe('mobile read states', () => {
    it.each([ProductionHome, ProductionInsights, FinanceHome, FinanceInsights, FinanceTasks, HrdHome, HrdInsights, HrdTasks, PurchasingHome, PurchasingInsights, PurchasingTasks, StockPage, OrdersPage, ReceivablesPage, SelectorPage])('%s shows unavailable and retry, not a zero dashboard', async (Page) => {
        render(await Page()); expect(screen.getByRole('alert')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' })); expect(m.refresh).toHaveBeenCalled();
    });
    it('renders grouped Production units and explicitly withholds target, efficiency, and scrap severity', async () => {
        m.production.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                audience: 'OPERATIONAL',
                links: {
                    maintenance: null,
                    attendance: null,
                    quickSpk: null,
                },
                health: {
                    outputToday: {
                        status: 'AVAILABLE',
                        data: {
                            processTotals: [
                                { processKey: 'MIXING', quantity: 12, unit: 'KG' },
                                { processKey: 'PACKING', quantity: 5, unit: 'PCS' },
                            ],
                        },
                    },
                    activeSpk: { status: 'AVAILABLE', data: { count: 2 } },
                    qcPending: { status: 'AVAILABLE', data: { count: 0 } },
                    downtime: {
                        status: 'AVAILABLE',
                        data: {
                            openCount: 0,
                            totalMinutesToday: 0,
                            thresholdMinutes: 30,
                            longest: null,
                        },
                    },
                    targetAttainment: { status: 'NOT_CONFIGURED', data: null },
                    scrapSeverity: { status: 'NOT_CONFIGURED', data: null },
                },
            },
        });

        render(await ProductionHome());
        expect(screen.getByText('12')).toBeTruthy();
        expect(screen.queryByTestId('attendance-overview')).toBeNull();
        expect(screen.getByText('KG')).toBeTruthy();
        expect(screen.getByText('5')).toBeTruthy();
        expect(screen.getByText('PCS')).toBeTruthy();
        expect(screen.getByText(/Target, attainment, dan efisiensi output belum dikonfigurasi/)).toBeTruthy();
        expect(screen.queryByText(/Efisiensi Output Target/)).toBeNull();

        cleanup();
        render(await ProductionInsights());
        expect(screen.getByText(/Target produksi, attainment, dan efisiensi output ditahan/)).toBeTruthy();
        expect(screen.getByText(/Scrap rate dan severity quantity ditahan/)).toBeTruthy();
        expect(screen.queryByText(/Total Scrapped/)).toBeNull();
    });

    it('shows Admin the operational view plus the Kepala Pabrik monitor and team attendance', async () => {
        m.auth.mockResolvedValue({ user: { id: 'admin', role: 'ADMIN' } });
        m.production.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                audience: 'OPERATIONAL',
                links: { maintenance: null, attendance: null, quickSpk: '/production/mobile/tasks/new' },
                health: {
                    outputToday: { status: 'AVAILABLE', data: { processTotals: [] } },
                    activeSpk: { status: 'AVAILABLE', data: { count: 0 } },
                    qcPending: { status: 'AVAILABLE', data: { count: 0 } },
                    downtime: { status: 'UNAVAILABLE', data: null },
                    targetAttainment: { status: 'NOT_CONFIGURED', data: null },
                    scrapSeverity: { status: 'NOT_CONFIGURED', data: null },
                },
            },
        });
        m.exec.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                stock: { status: 'UNAVAILABLE', data: null },
                materialCover: { status: 'UNAVAILABLE', data: null },
                purchasing: { status: 'AVAILABLE', data: { waitingReceiptCount: 4 } },
                workforce: { status: 'UNAVAILABLE', data: null },
            },
        });

        render(await ProductionHome());

        expect(m.exec).toHaveBeenCalled();
        expect(screen.getByText('Buat SPK mendadak')).toBeTruthy();
        expect(screen.getByText('PO Menunggu Terima')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Kehadiran Tim' })).toBeTruthy();
        expect(screen.getByTestId('attendance-overview')).toBeTruthy();
    });

    function insightsOverview(audience: 'OPERATIONAL' | 'EXECUTIVE') {
        return {
            generatedAt: '2026-10-09T00:00:00.000Z',
            audience,
            links: { maintenance: null, attendance: null, quickSpk: null },
            health: {
                outputToday: { status: 'AVAILABLE', data: { processTotals: [] } },
                activeSpk: { status: 'AVAILABLE', data: { count: 0 } },
                qcPending: { status: 'AVAILABLE', data: { count: 0 } },
                downtime: { status: 'UNAVAILABLE', data: null },
                targetAttainment: { status: 'NOT_CONFIGURED', data: null },
                scrapSeverity: { status: 'NOT_CONFIGURED', data: null },
            },
        };
    }

    it('keeps supervisor insights without the factory monitor and still shows withheld metrics', async () => {
        m.auth.mockResolvedValue({ user: { id: 'production', role: 'PRODUCTION' } });
        m.production.mockResolvedValue({ success: true, data: insightsOverview('OPERATIONAL') });

        render(await ProductionInsights());

        expect(screen.queryByTestId('factory-monitor-trends')).toBeNull();
        expect(screen.queryByTestId('factory-cost-trends')).toBeNull();
        expect(screen.getByText(/Target produksi, attainment, dan efisiensi output ditahan/)).toBeTruthy();
    });

    it('shows Kepala Pabrik the factory monitor but never the rupiah cost card', async () => {
        m.auth.mockResolvedValue({ user: { id: 'manager', role: 'FACTORY_MANAGER' } });
        m.production.mockResolvedValue({ success: true, data: insightsOverview('EXECUTIVE') });

        render(await ProductionInsights());

        expect(screen.getByTestId('factory-monitor-trends')).toBeTruthy();
        expect(screen.queryByTestId('factory-cost-trends')).toBeNull();
        expect(screen.queryByText(/Target produksi, attainment, dan efisiensi output ditahan/)).toBeNull();
    });

    it('shows Admin the factory monitor and the cost card', async () => {
        m.auth.mockResolvedValue({ user: { id: 'admin', role: 'ADMIN' } });
        m.production.mockResolvedValue({ success: true, data: insightsOverview('OPERATIONAL') });

        render(await ProductionInsights());

        expect(screen.getByTestId('factory-monitor-trends')).toBeTruthy();
        expect(screen.getByTestId('factory-cost-trends')).toBeTruthy();
        expect(screen.queryByText(/Target produksi, attainment, dan efisiensi output ditahan/)).toBeNull();
    });

    it('renders Factory Manager canonical section states without NO_RECORD or personal/nominal fields', async () => {
        m.production.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                audience: 'EXECUTIVE',
                links: {
                    maintenance: null,
                    attendance: null,
                    quickSpk: null,
                },
                health: {
                    outputToday: {
                        status: 'AVAILABLE',
                        data: { processTotals: [] },
                    },
                    activeSpk: { status: 'AVAILABLE', data: { count: 0 } },
                    qcPending: { status: 'AVAILABLE', data: { count: 0 } },
                    downtime: { status: 'UNAVAILABLE', data: null },
                    targetAttainment: { status: 'NOT_CONFIGURED', data: null },
                    scrapSeverity: { status: 'NOT_CONFIGURED', data: null },
                },
            },
        });
        m.exec.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                stock: { status: 'UNAVAILABLE', data: null },
                materialCover: { status: 'UNAVAILABLE', data: null },
                purchasing: {
                    status: 'AVAILABLE',
                    data: { waitingReceiptCount: 4 },
                },
                workforce: {
                    status: 'AVAILABLE',
                    data: {
                        activeCount: 12,
                        presentCount: 9,
                        absentCount: 2,
                        onLeaveCount: 1,
                    },
                },
            },
        });

        render(await ProductionHome());

        expect(screen.getByText(/Ringkasan stok tidak tersedia/)).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Kehadiran Tim' })).toBeTruthy();
        expect(screen.getByTestId('attendance-overview').getAttribute('data-recap-link')).toBe('false');
        expect(screen.getByText('PO Menunggu Terima')).toBeTruthy();
        expect(screen.getByText('Karyawan Aktif')).toBeTruthy();
        expect(screen.getByText('Hadir Tercatat')).toBeTruthy();
        expect(screen.getByText('Absen Tercatat')).toBeTruthy();
        expect(screen.getByText('Cuti Tercatat')).toBeTruthy();
        expect(screen.queryByText(/Tanpa Catatan|NO_RECORD/i)).toBeNull();
        expect(screen.queryByText(/Target, attainment, dan efisiensi output belum dikonfigurasi/)).toBeNull();
        expect(document.body.textContent).not.toMatch(
            /payroll|loan|salary|customer|employee id|harga|biaya/i,
        );
    });

    it('keeps a failed Sales home read distinct from an empty dashboard', async () => {
        render(await SalesHome());
        expect(screen.getByRole('alert').textContent).toContain(
            'Ringkasan sales lapangan belum tersedia',
        );
        expect(screen.queryByText(/Selamat/)).toBeNull();
    });

    it('keeps a failed warehouse read distinct from an empty dashboard', async () => {
        render(await WarehouseHome());
        expect(m.warehouse).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert').textContent).toContain(
            'Ringkasan gudang belum tersedia',
        );
        expect(screen.queryByText('Gudang Mobile')).toBeNull();
    });

    it('renders task freshness, full total/sample limit, 44px controls, and no unsafe Kiosk link', async () => {
        m.auth.mockResolvedValue({
            user: { id: 'production', role: 'PRODUCTION' },
        });
        m.spkList.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                total: 72,
                returned: 1,
                limit: 50,
                createHref: '/production/mobile/tasks/new',
                items: [
                    {
                        id: 'spk',
                        spkNumber: 'SPK-001',
                        productName: 'Synthetic product',
                        productCode: 'SYN',
                        status: 'IN_PROGRESS',
                        priority: 'URGENT',
                        progressPercent: 50,
                        plannedQty: 10,
                        actualQty: 5,
                        machineName: null,
                        locationName: null,
                        href: null,
                    },
                ],
            },
        });

        render(
            await ProductionTasks({
                searchParams: Promise.resolve({}),
            }),
        );

        expect(screen.getByText(/Menampilkan 1 dari 72 SPK/)).toBeTruthy();
        expect(screen.getByText(/Terakhir diperbarui/)).toBeTruthy();
        expect(screen.getByText(/tujuan Kiosk tidak diizinkan/)).toBeTruthy();
        expect(screen.queryByRole('link', { name: /SPK-001/ })).toBeNull();
        expect(screen.getByRole('link', { name: 'Semua' }).className).toContain(
            'min-h-11',
        );
        expect(screen.getByRole('link', { name: /Buat SPK/ }).className).toContain(
            'min-h-11',
        );
    });

    it('hides quick SPK from Factory Manager even with a secondary production role', async () => {
        m.auth.mockResolvedValue({
            user: {
                id: 'manager',
                role: 'FACTORY_MANAGER',
                roles: ['FACTORY_MANAGER', 'PRODUCTION'],
            },
        });
        m.spkList.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-09T00:00:00.000Z',
                items: [],
                total: 0,
                returned: 0,
                limit: 50,
                createHref: null,
            },
        });
        render(
            await ProductionTasks({
                searchParams: Promise.resolve({}),
            }),
        );
        expect(screen.queryByText('Buat SPK')).toBeNull();
    });

    it('renders useful invoice facts without a desktop dead-end link', async () => {
        m.finance.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-07T00:00:00.000Z',
                query: { type: 'AP', due: 'OVERDUE', bucket: 'ALL', page: 1 },
                counts: { total: 1, returned: 1, ar: 0, ap: 1, hasNext: false, pageSizePerType: 10 },
                invoices: [{ id: 'inv', type: 'AP', invoiceNumber: 'SYNTHETIC', partnerName: 'Example', invoiceDate: '2026-08-01T00:00:00Z', dueDate: '2026-09-01T00:00:00Z', remainingAmount: 600, status: 'PARTIAL', bucket: '1_30' }],
            },
        });
        render(await FinanceTasks());
        expect(screen.getByText('Sisa tagihan')).toBeTruthy();
        expect(screen.getByText(/Pembayaran, posting jurnal/)).toBeTruthy();
        expect(screen.getByRole('link', { name: /SYNTHETIC/ }).getAttribute('href')).toBe('/finance/mobile/invoices/ap/inv');
    });
    it('renders canonical HRD mobile states without recomputing or exposing personal rows', async () => {
        const overview = {
            generatedAt: '2026-10-09T00:00:00.000Z',
            workDate: '2026-10-09',
            yesterdayWorkDate: '2026-10-08',
            health: {
                activeHeadcount: { status: 'AVAILABLE', data: { count: 12 } },
                attendanceToday: {
                    status: 'AVAILABLE',
                    data: {
                        present: 0,
                        absent: 2,
                        onLeave: 1,
                        noRecord: 4,
                        late: 3,
                        outsideRadius: 0,
                        noSelfie: 0,
                        overtimeHours: 1.25,
                        isNonWorkingDay: false,
                    },
                },
                payrollReadiness: { status: 'NOT_CONFIGURED', data: null },
                employmentFollowUp: { status: 'UNAVAILABLE', data: null },
            },
            drivers: { status: 'NOT_CONFIGURED', data: null },
        };
        m.health.mockResolvedValue({ success: true, data: overview });

        render(await HrdHome());
        // Canonical counts are rendered as given, one card per status.
        const valueOf = (name: RegExp) =>
            screen.getByRole('link', { name }).textContent ?? '';
        expect(valueOf(/Hadir/)).toContain('0');
        expect(valueOf(/Terlambat/)).toContain('3');
        expect(valueOf(/Alfa/)).toContain('2');
        expect(valueOf(/Izin/)).toContain('1');
        expect(valueOf(/Belum absen/)).toContain('4');
        expect(screen.getByText('Belum ada periode payroll terbuka')).toBeTruthy();
        expect(
            screen.getByText('Tindak lanjut kepegawaian tidak tersedia'),
        ).toBeTruthy();
        expect(
            screen.getByRole('link', { name: /Hadir/ }).getAttribute('href'),
        ).toBe('/hrd/mobile/attendance?status=PRESENT');
        expect(overview).not.toHaveProperty('pendingLeaves');
        expect(overview).not.toHaveProperty('alerts');
        expect(screen.queryByText(/PRESENT|NO_RECORD|ABSENT/)).toBeNull();

        cleanup();
        render(await HrdInsights());
        expect(screen.getByText('Faktor per unit/shift belum dikonfigurasi')).toBeTruthy();
        expect(screen.getByText(/Perputaran karyawan, tren lembur, dan produktivitas ditahan/)).toBeTruthy();
        expect(screen.getByTestId('attendance-overview').getAttribute('data-recap-link')).toBe('false');
    });

    it('shows only the aggregate pending-leave count without exposing a desktop route', async () => {
        const overview = {
            generatedAt: '2026-10-09T00:00:00.000Z',
            attention: {
                pendingLeave: {
                    status: 'AVAILABLE',
                    data: { count: 35 },
                },
            },
        };
        m.hrd.mockResolvedValue({ success: true, data: overview });
        render(await HrdTasks());
        expect(screen.getByText(/35 pengajuan/)).toBeTruthy();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
            '35 hal menunggu Anda',
        );
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText(/workbench desktop HRD/)).toBeTruthy();
        expect(screen.queryByText('Example')).toBeNull();
        expect(overview).not.toHaveProperty('pendingLeaves');
        expect(overview).not.toHaveProperty('alerts');
    });
    it('renders an exception queue with mobile-safe detail links and no mutation control', async () => {
        m.purchasing.mockResolvedValue({
            success: true,
            data: {
                generatedAt: '2026-10-07T00:00:00.000Z',
                filter: 'DRAFT_PO',
                queue: {
                    total: 1,
                    returned: 1,
                    items: [{
                        id: 'po',
                        kind: 'DRAFT_PO',
                        title: 'SYNTHETIC PO',
                        subtitle: 'Example',
                        status: 'DRAFT',
                        priority: 'NORMAL',
                        href: '/purchasing/mobile/orders/po',
                        sortAt: '2026-10-07T00:00:00.000Z',
                    }],
                },
            },
        });
        render(await PurchasingTasks({
            searchParams: Promise.resolve({ filter: 'DRAFT_PO' }),
        }));
        expect(screen.getByText(/Menampilkan 1 dari 1 exception/)).toBeTruthy();
        expect(screen.getByRole('link', { name: /SYNTHETIC PO/ }).getAttribute('href')).toBe('/purchasing/mobile/orders/po');
        expect(screen.queryByRole('button', { name: /approve|setuju|ubah/i })).toBeNull();
    });
    it('excludes customer-owned and hidden-location quantities from physical stock', async () => {
        m.products.mockResolvedValue({ success: true, data: [{ id: 'p', name: 'Variant', skuCode: 'SYNTH', primaryUnit: 'KG', product: { name: 'Product', productType: 'FINISHED_GOOD' }, inventories: [{ locationId: 'own', quantity: 5 }, { locationId: 'customer', quantity: 90 }, { locationId: 'hidden', quantity: 40 }] }] });
        m.locations.mockResolvedValue({ success: true, data: [{ id: 'own', name: 'Company', locationType: 'OWNED', locationPurpose: 'FINISHED_GOOD' }, { id: 'customer', name: 'Customer inventory', locationType: 'CUSTOMER_OWNED', locationPurpose: 'FINISHED_GOOD' }] });
        const element = await StockPage();
        expect(element.props.products[0].inventories).toEqual([{ locationId: 'own', quantity: 5 }]);
        render(element); expect(screen.queryByText('Unknown')).toBeNull(); expect(screen.getByText('Total Stok Fisik')).toBeTruthy();
    });
    it('keeps no-portals on a terminal page instead of a redirect loop', async () => {
        m.portals.mockResolvedValue({ success: true, data: [] }); render(await SelectorPage());
        expect(screen.getByRole('status').textContent).toContain('Belum ada portal mobile'); expect(m.redirect).not.toHaveBeenCalled();
    });

    it('renders all eligible ADMIN portal links without redirecting to one workspace', async () => {
        m.auth.mockResolvedValue({ user: { id: 'admin', role: 'ADMIN' } });
        const portals = getAvailableMobilePortals({
            user: { role: 'ADMIN' },
            permissions: 'ALL',
            activeModules: ['CORE', 'SALES', 'INVENTORY', 'PRODUCTION', 'PURCHASING', 'FINANCE', 'HRD', 'MAKLON'],
            rollout: { 'mobile.portal.admin.enabled': true },
        });
        m.portals.mockResolvedValue({ success: true, data: portals });
        render(await SelectorPage({ searchParams: Promise.resolve({ choose: '1' }) }));
        expect(portals).toHaveLength(8);
        for (const portal of portals) {
            expect(screen.getByRole('link', { name: new RegExp(portal.title) }).getAttribute('href')).toBe(portal.path);
        }
        expect(screen.queryByRole('link', { name: /Marketing Supervisor|Maklon Mobile/ })).toBeNull();
        expect(m.redirect).not.toHaveBeenCalled();
    });

    it('keeps an explicit portal choice on the selector when only one portal is available', async () => {
        m.portals.mockResolvedValue({
            success: true,
            data: [{
                id: 'finance', title: 'Finance Mobile', description: 'Ringkasan',
                path: '/finance/mobile', icon: 'Wallet', status: 'ACTIVE',
            }],
        });
        render(await SelectorPage({
            searchParams: Promise.resolve({ choose: '1' }),
        }));
        expect(screen.getByRole('link', { name: /Finance Mobile/ })).toBeTruthy();
        expect(m.redirect).not.toHaveBeenCalled();
    });

    it('still redirects an automatic landing when only one portal is available', async () => {
        m.portals.mockResolvedValue({
            success: true,
            data: [{
                id: 'finance', title: 'Finance Mobile', description: 'Ringkasan',
                path: '/finance/mobile', icon: 'Wallet', status: 'ACTIVE',
            }],
        });
        await SelectorPage();
        expect(m.redirect).toHaveBeenCalledWith('/finance/mobile');
    });

    it('shows a direct-route denial without auto-redirecting the only remaining portal', async () => {
        m.portals.mockResolvedValue({
            success: true,
            data: [{
                id: 'finance', title: 'Finance Mobile', description: 'Ringkasan',
                path: '/finance/mobile', icon: 'Wallet', status: 'ACTIVE',
            }],
        });
        render(await SelectorPage({
            searchParams: Promise.resolve({ reason: 'resource' }),
        }));
        expect(screen.getByRole('alert').textContent).toContain('dicabut');
        expect(m.redirect).not.toHaveBeenCalled();
    });
    it('distinguishes absent and not-recorded and submits NO_RECORD as derived filter', () => {
        render(<HrdAttendanceClient initialFilters={{}} initialData={{ generatedAt: '', date: '2026-09-23', totalEmployees: 3, presentCount: 1, absentCount: 0, onLeaveCount: 0, noRecordCount: 2, shifts: [], records: [] }} />);
        expect(screen.getByText('Belum absen', { selector: 'div' })).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Status absensi'), { target: { value: 'NO_RECORD' } });
        fireEvent.click(screen.getByRole('button', { name: 'Terapkan' })); expect(m.push).toHaveBeenCalledWith('/hrd/mobile/attendance?date=2026-09-23&status=NO_RECORD');
    });
});
