import { beforeEach, describe, expect, it, vi } from 'vitest';

const LOGIN = new Error('LOGIN_DIPERLUKAN');
const mocks = vi.hoisted(() => ({
    requireAuth: vi.fn(),
    kioskSession: vi.fn(),
    // Akses database apa pun sebelum guard langsung menggagalkan tes.
    prisma: new Proxy({}, {
        get: (_target, prop) => {
            throw new Error(`Database disentuh sebelum login: ${String(prop)}`);
        },
    }),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: <T,>(fn: T) => fn }));
vi.mock('@/lib/core/prisma', () => ({
    prisma: mocks.prisma,
    getTenantIdFromContext: () => null,
    getTenantDbFromContext: () => null,
}));
vi.mock('@/lib/auth/kiosk-operator-session', () => ({ getKioskOperatorSession: mocks.kioskSession }));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({
    requireAuth: mocks.requireAuth,
    requirePlanningRole: vi.fn(),
    requireProductionLeaderRole: vi.fn(),
    requireRole: vi.fn(),
    requireWarehouseResourcePermission: vi.fn(),
}));
vi.mock('@/lib/errors/errors', async (load) => ({
    ...(await load<typeof import('@/lib/errors/errors')>()),
    safeAction: <T,>(fn: () => Promise<T>) => fn(),
}));

import * as importActions from '../core/import';
import * as analytics from '../core/analytics';
import * as maklonCost from '../maklon/maklon-cost';
import * as maklonReport from '../maklon/maklon-report';
import * as maklonReceipt from '../maklon/maklon-receipt';
import * as deliveries from '../inventory/deliveries';
import * as locations from '../inventory/locations';
import * as workShifts from '../admin/work-shifts';
import * as boms from '../production/boms';
import * as machines from '../production/machines';
import * as mrp from '../production/production-mrp';
import * as orders from '../production/production-orders';
import * as stages from '../production/machine-stage-settings';
import * as costHistory from '../finance/cost-history';

const range = { startDate: new Date(), endDate: new Date() };
const period = { from: new Date(), to: new Date() };
const cases: Array<[string, () => Promise<unknown>]> = [
    ['importProducts', () => importActions.importProducts([])],
    ['getExistingSKUs', () => importActions.getExistingSKUs()],
    ['exportSalesAnalytics', () => analytics.exportSalesAnalytics(period)],
    ['exportProductionAnalytics', () => analytics.exportProductionAnalytics(period)],
    ['getProductionAnalytics', () => analytics.getProductionAnalytics(period)],
    ['addMaklonCostAction', () => maklonCost.addMaklonCostAction({ productionOrderId: 'x', costType: 'OTHER', amount: 1 })],
    ['removeMaklonCostAction', () => maklonCost.removeMaklonCostAction('x', 'y')],
    ['getMaklonReport', () => maklonReport.getMaklonReport()],
    ['getMaklonCustomers', () => maklonReport.getMaklonCustomers()],
    ['getMaklonReceipt', () => maklonReceipt.getMaklonReceipt('x')],
    ['getDeliveryOrders', () => deliveries.getDeliveryOrders()],
    ['getClosedDeliveryOrders', () => deliveries.getClosedDeliveryOrders(range)],
    ['getOpenDeliveryOrders', () => deliveries.getOpenDeliveryOrders()],
    ['getOpenDeliveryOrderCount', () => deliveries.getOpenDeliveryOrderCount()],
    ['getDeliveryOrderById', () => deliveries.getDeliveryOrderById('x')],
    ['getLocations', () => locations.getLocations()],
    ['getCustomerOwnedLocations', () => locations.getCustomerOwnedLocations()],
    ['getWorkShifts', () => workShifts.getWorkShifts()],
    ['getBoms', () => boms.getBoms()],
    ['getBom', () => boms.getBom('x')],
    ['getProductVariants', () => boms.getProductVariants()],
    ['getMachines', () => machines.getMachines()],
    ['getMachineById', () => machines.getMachineById('x')],
    ['getMachineHistory', () => machines.getMachineHistory('x')],
    ['getBomWithInventory', () => mrp.getBomWithInventory('x', 'y', 1)],
    ['getInitData', () => orders.getInitData()],
    ['getProductionOrders', () => orders.getProductionOrders()],
    ['getProductionOrdersList', () => orders.getProductionOrdersList()],
    ['getMachineStageMap', () => stages.getMachineStageMap()],
];

describe('action server menolak pemanggil tanpa login', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.requireAuth.mockRejectedValue(LOGIN);
        mocks.kioskSession.mockResolvedValue(null);
    });

    it.each(cases)('%s', async (_name, call) => {
        await expect(call()).rejects.toBe(LOGIN);
    });

    it('fungsi biaya internal tidak diekspor sebagai action', () => {
        expect(Object.keys(costHistory).sort()).toEqual(['getCostHistory', 'updateStandardCost']);
    });
});
