import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFactoryMonitorCosts } from '../factory-monitor-costs';

const m = vi.hoisted(() => ({
    auth: vi.fn(),
    portal: vi.fn(),
    tenantDb: vi.fn(),
    orderFindMany: vi.fn(),
    costReport: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: m.auth }));
vi.mock('@/lib/mobile/mobile-portal-access', () => ({
    requireMobilePortalAccess: m.portal,
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {},
    getTenantDbFromContext: () => m.tenantDb(),
}));
vi.mock('@/services/accounting/costing-service', () => ({
    CostingService: { getPeriodCostReport: m.costReport },
}));

function session(roles: string[]) {
    m.auth.mockResolvedValue({
        user: {
            id: 'u1',
            role: roles[0],
            roles,
            allowedResources: 'ALL',
        },
    });
}

function oneOrderReport() {
    return {
        costs: [
            {
                productionOrderId: 'spk-1',
                orderNumber: 'SPK-1',
                status: 'COMPLETED',
                materialCost: 100,
                machineCost: 0,
                laborCost: 50,
                overheadCost: 0,
                totalCost: 150,
                quantityProduced: 10,
                unitCost: 15,
            },
        ],
        conversion: {
            enabled: false,
            pool: 0,
            allocated: 0,
            unallocated: 0,
            byAccount: [],
        },
    };
}

describe('getFactoryMonitorCosts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        m.portal.mockResolvedValue({ permissions: 'ALL' });
        m.tenantDb.mockReturnValue({
            productionOrder: { findMany: m.orderFindMany },
        });
        m.costReport.mockResolvedValue(oneOrderReport());
        m.orderFindMany.mockResolvedValue([
            {
                id: 'spk-1',
                bom: {
                    category: 'MIXING',
                    productVariant: { primaryUnit: 'KG' },
                },
            },
        ]);
    });

    it('returns per-unit cost series to an ADMIN', async () => {
        session(['ADMIN']);

        const result = await getFactoryMonitorCosts();

        expect(result).toMatchObject({
            success: true,
            data: {
                conversionEnabled: false,
                series: [
                    expect.objectContaining({ process: 'MIXING', unit: 'KG' }),
                ],
            },
        });
        expect(m.portal).toHaveBeenCalledWith('production-supervisor');
    });

    it('allows a user who also holds the ADMIN role', async () => {
        session(['FACTORY_MANAGER', 'ADMIN']);

        const result = await getFactoryMonitorCosts();

        expect(result).toMatchObject({ success: true });
    });

    it.each([['FACTORY_MANAGER'], ['PRODUCTION'], ['FINANCE']])(
        'rejects %s before any portal or cost query runs',
        async (role) => {
            session([role]);

            expect(await getFactoryMonitorCosts()).toMatchObject({
                success: false,
                code: 'AUTHORIZATION_ERROR',
            });
            expect(m.portal).not.toHaveBeenCalled();
            expect(m.costReport).not.toHaveBeenCalled();
            expect(m.orderFindMany).not.toHaveBeenCalled();
        },
    );

    it('reports a missing tenant context as a business rule failure', async () => {
        session(['ADMIN']);
        m.tenantDb.mockReturnValue(undefined);

        expect(await getFactoryMonitorCosts()).toMatchObject({
            success: false,
            code: 'BUSINESS_RULE_VIOLATION',
        });
        expect(m.costReport).not.toHaveBeenCalled();
    });

    it('rejects an unsupported month window before reading costs', async () => {
        session(['ADMIN']);

        expect(await getFactoryMonitorCosts({ months: 13 })).toMatchObject({
            success: false,
            code: 'VALIDATION_ERROR',
        });
        expect(m.costReport).not.toHaveBeenCalled();
    });

    it('passes the requested month window to the reader', async () => {
        session(['ADMIN']);

        const result = await getFactoryMonitorCosts({ months: 3 });

        expect(result).toMatchObject({
            success: true,
            data: { months: expect.any(Array) },
        });
        expect(m.costReport).toHaveBeenCalledTimes(3);
    });
});
