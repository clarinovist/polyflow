import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
    auth: vi.fn(),
    portal: vi.fn(),
    read: vi.fn(),
    tenantDb: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/mobile/mobile-portal-access', () => ({
    requireMobilePortalAccess: m.portal,
}));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: m.auth }));
vi.mock('@/lib/core/prisma', () => ({ getTenantDbFromContext: m.tenantDb }));
vi.mock('@/services/production/factory-monitor/reader', () => ({
    readFactoryMonitorTrends: m.read,
}));

import { getFactoryMonitorTrends } from '../factory-monitor';

const MONITOR_PERMISSIONS = [
    '/production/daily',
    '/warehouse/inventory',
    '/purchasing/requests',
    '/purchasing/orders',
];
const TRENDS = {
    generatedAt: '2026-12-05T03:00:00.000Z',
    from: '2026-11-28',
    to: '2026-12-04',
};
const TENANT_DB = { name: 'tenant-db' };

function sessionAs(role: string) {
    return { user: { id: 'u1', role } };
}

beforeEach(() => {
    vi.clearAllMocks();
    m.auth.mockResolvedValue(sessionAs('ADMIN'));
    m.portal.mockResolvedValue({ permissions: 'ALL' });
    m.read.mockResolvedValue(TRENDS);
    m.tenantDb.mockReturnValue(TENANT_DB);
});

describe('getFactoryMonitorTrends access', () => {
    it('returns trends for an admin', async () => {
        const result = await getFactoryMonitorTrends({ days: 30 });

        expect(result).toEqual({ success: true, data: TRENDS });
        expect(m.read).toHaveBeenCalledWith(TENANT_DB, { days: 30 });
    });

    it('returns trends for a factory manager with every monitor resource', async () => {
        m.auth.mockResolvedValue(sessionAs('FACTORY_MANAGER'));
        m.portal.mockResolvedValue({ permissions: MONITOR_PERMISSIONS });

        const result = await getFactoryMonitorTrends({ days: 7 });

        expect(result).toMatchObject({ success: true, data: TRENDS });
    });

    it('rejects a factory manager missing a monitor resource', async () => {
        m.auth.mockResolvedValue(sessionAs('FACTORY_MANAGER'));
        m.portal.mockResolvedValue({ permissions: ['/production/daily'] });

        const result = await getFactoryMonitorTrends({ days: 7 });

        expect(result).toMatchObject({
            success: false,
            error: 'Izin monitoring eksekutif kepala pabrik belum lengkap.',
        });
        expect(m.read).not.toHaveBeenCalled();
    });

    it('rejects an operational production user', async () => {
        m.auth.mockResolvedValue(sessionAs('PRODUCTION'));

        const result = await getFactoryMonitorTrends({ days: 7 });

        expect(result).toMatchObject({
            success: false,
            error: 'Hanya kepala pabrik atau admin yang dapat melihat ringkasan eksekutif.',
        });
        expect(m.read).not.toHaveBeenCalled();
    });
});

describe('getFactoryMonitorTrends input and context', () => {
    it('rejects an unsupported range before reading', async () => {
        const result = await getFactoryMonitorTrends({ days: 14 });

        expect(result).toMatchObject({
            success: false,
            error: 'Rentang hari tidak didukung',
        });
        expect(m.read).not.toHaveBeenCalled();
    });

    it('rejects a missing days value before reading', async () => {
        const result = await getFactoryMonitorTrends({} as never);

        expect(result).toMatchObject({ success: false });
        expect(m.read).not.toHaveBeenCalled();
    });

    it('fails when the tenant context is missing', async () => {
        m.tenantDb.mockReturnValue(undefined);

        const result = await getFactoryMonitorTrends({ days: 7 });

        expect(result).toMatchObject({
            success: false,
            error: 'Konteks tenant monitor pabrik tidak tersedia.',
        });
        expect(m.read).not.toHaveBeenCalled();
    });
});
