import { describe, it, expect } from 'vitest';
import {
    MOBILE_PORTAL_REGISTRY,
    MOBILE_ROUTE_ALIASES,
    getMobilePortalById,
    getMobilePortalByPath,
    getMobilePortalsByStatus,
    isMobilePortalPath,
    resolveMobileAlias,
} from '../mobile-portal-registry';

describe('mobile-portal-registry', () => {
    // ── Registry shape ──────────────────────────────────────────────
    describe('MOBILE_PORTAL_REGISTRY', () => {
        it('has at least 3 ACTIVE portals', () => {
            const active = getMobilePortalsByStatus('ACTIVE');
            expect(active.length).toBeGreaterThanOrEqual(3);
        });

        it('every portal has required fields', () => {
            for (const portal of MOBILE_PORTAL_REGISTRY) {
                expect(portal.id).toBeTruthy();
                expect(portal.title).toBeTruthy();
                expect(portal.path).toMatch(/^\//);
                expect(portal.moduleKey).toBeTruthy();
                expect(portal.roles.length).toBeGreaterThan(0);
                expect(portal.resourceRules.length).toBeGreaterThan(0);
                expect(portal.navigation).toBeDefined();
            }
        });

        it('types production-supervisor resources and capability by role', () => {
            const portal = getMobilePortalById('production-supervisor');
            expect(portal!.roles).toContain('FACTORY_MANAGER');
            expect(portal!.roles).toContain('PRODUCTION');
            expect(portal!.roles).toContain('PLANNING');
            expect(portal!.capabilities).toContain(
                'feature:mobile-maintenance-approval',
            );
            expect(
                portal!.resourceRules.find((rule) =>
                    rule.roles.includes('FACTORY_MANAGER'),
                ),
            ).toMatchObject({
                match: 'ALL',
                permissionRoots: [
                    '/production/daily',
                    '/warehouse/inventory',
                    '/purchasing/requests',
                    '/purchasing/orders',
                ],
            });
        });

        it('registers Admin Mobile as an opt-in beta with approval capability and Tanya navigation', () => {
            expect(getMobilePortalById('admin')).toMatchObject({
                path: '/mobile/admin',
                status: 'BETA',
                roles: ['ADMIN'],
                roleMatch: 'ANY',
                rolloutKey: 'mobile.portal.admin.enabled',
                adminAccess: 'EXISTING_GUARDS',
                capabilities: ['feature:mobile-admin-approvals'],
                dataDependencies: expect.arrayContaining([
                    { moduleKey: 'PRODUCTION', permissionRoots: ['/production'], match: 'ANY' },
                    { moduleKey: 'INVENTORY', permissionRoots: ['/warehouse/inventory'], match: 'ANY' },
                    { moduleKey: 'PURCHASING', permissionRoots: ['/purchasing'], match: 'ANY' },
                    { moduleKey: 'FINANCE', permissionRoots: ['/finance'], match: 'ANY' },
                    { moduleKey: 'HRD', permissionRoots: ['/hrd'], match: 'ANY' },
                ]),
            });
            expect(getMobilePortalById('admin')?.navigation.map((item) => item.path)).toEqual([
                '/mobile/admin',
                '/mobile/admin/attention',
                '/mobile/admin/insights',
                '/mobile/admin/ask',
            ]);
        });

        it('registers Marketing as a rollout-gated read-only supervisor beta', () => {
            expect(getMobilePortalById('marketing-supervisor')).toMatchObject({
                path: '/field/marketing',
                moduleKey: 'SALES',
                mode: 'SUPERVISION',
                status: 'BETA',
                roles: ['MARKETING'],
                rolloutKey: 'mobile.portal.marketing.enabled',
                adminAccess: 'READ_ONLY',
            });
            expect(
                getMobilePortalById('marketing-supervisor')?.navigation.map(
                    (item) => item.label,
                ),
            ).toEqual(['Hari Ini', 'Tim', 'Review', 'Insight']);
        });

        it('keeps planned portals detached from rollout until their implementation batch', () => {
            expect(getMobilePortalById('maklon')?.rolloutKey).toBeUndefined();
        });

        it('does not add rollout keys retroactively to ACTIVE portals', () => {
            expect(
                getMobilePortalsByStatus('ACTIVE').every(
                    (portal) => portal.rolloutKey === undefined,
                ),
            ).toBe(true);
        });

        it('explicitly reviews ADMIN access per portal without changing operational roles', () => {
            expect(Object.fromEntries(MOBILE_PORTAL_REGISTRY.map(p => [p.id, p.adminAccess]))).toEqual({
                'sales-field': 'EXISTING_GUARDS',
                'marketing-supervisor': 'READ_ONLY',
                warehouse: 'EXISTING_GUARDS',
                'production-kiosk': 'EXISTING_GUARDS',
                'production-supervisor': 'EXISTING_GUARDS',
                purchasing: 'EXISTING_GUARDS',
                finance: 'EXISTING_GUARDS',
                'hrd-supervisor': 'EXISTING_GUARDS',
                admin: 'EXISTING_GUARDS',
                maklon: 'NONE',
            });
            expect(getMobilePortalById('hrd-supervisor')?.roles).toEqual(['HRD']);
            expect(getMobilePortalById('maklon')?.status).toBe('PLANNED');
        });

        it('no duplicate IDs', () => {
            const ids = MOBILE_PORTAL_REGISTRY.map((p) => p.id);
            expect(new Set(ids).size).toBe(ids.length);
        });

        it('no duplicate paths', () => {
            const paths = MOBILE_PORTAL_REGISTRY.map((p) => p.path);
            expect(new Set(paths).size).toBe(paths.length);
        });
    });

    // ── getMobilePortalById ──────────────────────────────────────────
    describe('getMobilePortalById', () => {
        it('returns sales-field portal', () => {
            const portal = getMobilePortalById('sales-field');
            expect(portal).toBeDefined();
            expect(portal!.path).toBe('/field/sales');
            expect(portal!.status).toBe('ACTIVE');
        });

        it('lists the four sales field tabs in navigation', () => {
            const portal = getMobilePortalById('sales-field');
            expect(
                portal!.navigation.map((item) => [item.id, item.label, item.path]),
            ).toEqual([
                ['home', 'Kunjungan', '/field/sales'],
                ['orders', 'Order', '/field/sales/orders'],
                ['collection', 'Tagih', '/field/sales/collection'],
                ['stock', 'Stok', '/field/sales/stock'],
            ]);
        });

        it('returns warehouse portal', () => {
            const portal = getMobilePortalById('warehouse');
            expect(portal).toBeDefined();
            expect(portal!.path).toBe('/warehouse/mobile');
            expect(portal!.status).toBe('ACTIVE');
        });

        it('returns production-kiosk portal', () => {
            const portal = getMobilePortalById('production-kiosk');
            expect(portal).toBeDefined();
            expect(portal!.path).toBe('/kiosk');
            expect(portal!.status).toBe('ACTIVE');
        });

        it('returns undefined for unknown ID', () => {
            expect(getMobilePortalById('unknown' as any)).toBeUndefined();
        });
    });

    // ── getMobilePortalsByStatus ─────────────────────────────────────
    describe('getMobilePortalsByStatus', () => {
        it('ACTIVE portals include sales, warehouse, kiosk', () => {
            const active = getMobilePortalsByStatus('ACTIVE');
            const paths = active.map((p) => p.path);
            expect(paths).toContain('/field/sales');
            expect(paths).toContain('/warehouse/mobile');
            expect(paths).toContain('/kiosk');
        });

        it('PLANNED portals include maklon', () => {
            const planned = getMobilePortalsByStatus('PLANNED');
            const ids = planned.map((p) => p.id);
            expect(ids).toContain('maklon');
        });
    });

    // ── isMobilePortalPath ───────────────────────────────────────────
    describe('isMobilePortalPath', () => {
        it.each([
            ['/field/sales', true],
            ['/field/sales/orders', true],
            ['/field/marketing', true],
            ['/field/marketing/reviews', true],
            ['/warehouse/mobile', true],
            ['/warehouse/mobile/incoming', true],
            ['/kiosk', true],
            ['/kiosk/attendance', true],
            ['/production/mobile', true],
            ['/purchasing/mobile', true],
            ['/finance/mobile', true],
            ['/hrd/mobile', true],
            ['/mobile/admin', true],
            ['/mobile/admin/attention', true],
            ['/maklon/mobile', true],
            ['/sales/mobile/orders', true],
            ['/dashboard', false],
            ['/sales', false],
            ['/finance', false],
        ])('path "%s" → %s', (path, expected) => {
            expect(isMobilePortalPath(path)).toBe(expected);
        });
    });

    describe('getMobilePortalByPath', () => {
        it('resolves canonical and legacy deep links to one portal', () => {
            expect(getMobilePortalByPath('/field/sales/orders')?.id).toBe(
                'sales-field',
            );
            expect(getMobilePortalByPath('/sales/mobile/orders')?.id).toBe(
                'sales-field',
            );
        });
    });

    // ── resolveMobileAlias ──────────────────────────────────────────
    describe('resolveMobileAlias', () => {
        it('resolves /sales/mobile to /field/sales', () => {
            expect(resolveMobileAlias('/sales/mobile')).toBe('/field/sales');
        });

        it('resolves /sales/mobile/orders to /field/sales/orders', () => {
            expect(resolveMobileAlias('/sales/mobile/orders')).toBe(
                '/field/sales/orders',
            );
        });

        it('resolves /sales/mobile/customers/123 to /field/sales/customers/123', () => {
            expect(resolveMobileAlias('/sales/mobile/customers/123')).toBe(
                '/field/sales/customers/123',
            );
        });

        it('returns non-aliased paths unchanged', () => {
            expect(resolveMobileAlias('/field/sales')).toBe('/field/sales');
            expect(resolveMobileAlias('/warehouse/mobile')).toBe(
                '/warehouse/mobile',
            );
            expect(resolveMobileAlias('/dashboard')).toBe('/dashboard');
        });
    });

    // ── Route aliases ────────────────────────────────────────────────
    describe('MOBILE_ROUTE_ALIASES', () => {
        it('maps /sales/mobile to /field/sales', () => {
            expect(MOBILE_ROUTE_ALIASES['/sales/mobile']).toBe('/field/sales');
        });
    });
});
