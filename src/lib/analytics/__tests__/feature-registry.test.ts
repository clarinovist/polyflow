import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
    resolveFeatureFromPath,
    normalizePathname,
    getAllRegisteredFeatures,
    isExcludedPath,
    resolveEmployeePortalFeature,
} from '../feature-registry';

const APP_DIR = join(process.cwd(), 'src', 'app');
const SAMPLE_SEGMENT = 'sample-id';

/** Every App Router page as a concrete sample URL ([id] → sample-id, (group) dropped). */
function listAppPagePaths(): string[] {
    const entries = readdirSync(APP_DIR, { recursive: true, encoding: 'utf8' });
    return entries
        .filter((entry) => entry.split(sep).pop() === 'page.tsx')
        .filter((entry) => !entry.split(sep).includes('__tests__'))
        .map((entry) => {
            const segments = relative('.', entry)
                .split(sep)
                .slice(0, -1)
                .filter((segment) => !/^\(.*\)$/.test(segment))
                .map((segment) => (/^\[.*\]$/.test(segment) ? SAMPLE_SEGMENT : segment));
            return '/' + segments.join('/');
        });
}

describe('Feature Registry', () => {
    it('normalizes pathnames correctly', () => {
        expect(normalizePathname('/sales/orders?tab=active#item-1')).toBe('/sales/orders');
        expect(normalizePathname('/production/orders/123/')).toBe('/production/orders/123');
        expect(normalizePathname('sales/customers')).toBe('/sales/customers');
    });

    it('resolves static sales and warehouse routes to exact feature keys', () => {
        const salesRes = resolveFeatureFromPath('/sales/orders');
        expect(salesRes).toEqual({
            featureKey: 'sales.orders.list',
            moduleKey: 'sales',
            label: 'Daftar Sales Order',
        });

        const whRes = resolveFeatureFromPath('/warehouse/inventory');
        expect(whRes).toEqual({
            featureKey: 'warehouse.inventory.list',
            moduleKey: 'warehouse',
            label: 'Stok Barang & Material',
        });

        const finRes = resolveFeatureFromPath('/finance/coa');
        expect(finRes).toEqual({
            featureKey: 'finance.coa',
            moduleKey: 'finance',
            label: 'Bagan Akun (CoA)',
        });
    });

    it('resolves dashboard sub-routes before generic dashboard overview', () => {
        const prodRes = resolveFeatureFromPath('/dashboard/products');
        expect(prodRes?.featureKey).toBe('dashboard.products');

        const overviewRes = resolveFeatureFromPath('/dashboard');
        expect(overviewRes?.featureKey).toBe('dashboard.overview');
    });

    it('resolves dynamic detail routes without leaking dynamic IDs', () => {
        const res = resolveFeatureFromPath('/sales/orders/so-9988-77');
        expect(res).toEqual({
            featureKey: 'sales.orders.detail',
            moduleKey: 'sales',
            label: 'Detail Sales Order',
        });
        expect(res?.featureKey).not.toContain('so-9988-77');
    });

    it('excludes static assets, login, auth, kiosk hub root, my, and admin platform pages', () => {
        expect(resolveFeatureFromPath('/_next/static/chunks/main.js')).toBeNull();
        expect(resolveFeatureFromPath('/api/auth/session')).toBeNull();
        expect(resolveFeatureFromPath('/login')).toBeNull();
        expect(resolveFeatureFromPath('/admin/super-admin')).toBeNull();
        expect(resolveFeatureFromPath('/kiosk')).toBeNull();
        expect(resolveFeatureFromPath('/my/absensi')).toBeNull();
    });

    it('resolves kiosk shop-floor sub-routes (not excluded like the hub root)', () => {
        expect(resolveFeatureFromPath('/kiosk/jobs')).toEqual({
            featureKey: 'kiosk.jobs.list',
            moduleKey: 'kiosk',
            label: 'Daftar Job Kiosk Produksi',
        });

        const detailRes = resolveFeatureFromPath('/kiosk/jobs/po-123');
        expect(detailRes).toEqual({
            featureKey: 'kiosk.jobs.detail',
            moduleKey: 'kiosk',
            label: 'Fokus Job Kiosk Produksi',
        });
        expect(detailRes?.featureKey).not.toContain('po-123');

        expect(resolveFeatureFromPath('/kiosk/production/hd')).toEqual({
            featureKey: 'kiosk.production_form',
            moduleKey: 'kiosk',
            label: 'Input Produksi Kiosk (HD)',
        });

        expect(resolveFeatureFromPath('/kiosk/attendance')).toEqual({
            featureKey: 'kiosk.attendance',
            moduleKey: 'kiosk',
            label: 'Presensi Kiosk',
        });
    });

    it('returns null for unregistered / arbitrary paths (allowlist enforcement)', () => {
        expect(resolveFeatureFromPath('/unknown-path/foo/bar')).toBeNull();
    });

    it('resolves mobile portal routes per module', () => {
        expect(resolveFeatureFromPath('/production/mobile/tasks')).toEqual({
            featureKey: 'production.mobile.tasks',
            moduleKey: 'production',
            label: 'Tugas Mobile Produksi',
        });
        expect(resolveFeatureFromPath('/production/mobile/tasks/new')).toEqual({
            featureKey: 'production.mobile.tasks',
            moduleKey: 'production',
            label: 'Tugas Mobile Produksi',
        });
        expect(resolveFeatureFromPath('/finance/mobile/insights')).toEqual({
            featureKey: 'finance.mobile.insights',
            moduleKey: 'finance',
            label: 'Insight Mobile Finance',
        });
        expect(resolveFeatureFromPath('/mobile/admin')).toEqual({
            featureKey: 'dashboard.mobile_admin',
            moduleKey: 'dashboard',
            label: 'Admin Mobile Command Center',
        });
        expect(resolveFeatureFromPath('/mobile/admin/attention')).toEqual({
            featureKey: 'dashboard.mobile_admin',
            moduleKey: 'dashboard',
            label: 'Admin Mobile Command Center',
        });
        expect(resolveFeatureFromPath('/mobile')).toEqual({
            featureKey: 'mobile.hub',
            moduleKey: 'mobile',
            label: 'Pemilih Portal Mobile',
        });
    });

    it('resolves HRD alerts and piece rates', () => {
        expect(resolveFeatureFromPath('/hrd/alerts')?.featureKey).toBe('hrd.alerts');
        expect(resolveFeatureFromPath('/hrd/piece-rates')?.featureKey).toBe('hrd.piece-rates');
    });

    it('resolves the HRD company holiday page', () => {
        expect(resolveFeatureFromPath('/hrd/holidays')?.featureKey).toBe('hrd.holidays');
    });

    it('resolves sales reports individually', () => {
        expect(resolveFeatureFromPath('/sales/reports/margin')?.featureKey).toBe('sales.reports.margin');
        expect(resolveFeatureFromPath('/sales/pipeline')?.featureKey).toBe('sales.pipeline');
        expect(resolveFeatureFromPath('/sales/orders/so-1/edit')?.featureKey).toBe('sales.orders.edit');
    });

    it('resolves finance operations and edit pages', () => {
        expect(resolveFeatureFromPath('/finance/returns')?.featureKey).toBe('finance.returns.list');
        expect(resolveFeatureFromPath('/finance/returns/r-9')?.featureKey).toBe('finance.returns.detail');
        expect(resolveFeatureFromPath('/finance/rekap-piutang')?.featureKey).toBe('finance.rekap.piutang');
        expect(resolveFeatureFromPath('/finance/journals/j-1/edit')?.featureKey).toBe('finance.journals.edit');
    });

    it('resolves production operations and maklon/distribution', () => {
        expect(resolveFeatureFromPath('/production/daily-report')?.featureKey).toBe('production.daily-report');
        expect(resolveFeatureFromPath('/production/runs/run-7')?.featureKey).toBe('production.runs.detail');
        expect(resolveFeatureFromPath('/warehouse/maklon/receipts')?.featureKey).toBe('warehouse.maklon.receipts');
        expect(resolveFeatureFromPath('/distribution')?.featureKey).toBe('distribution.overview');
    });

    it('resolves previously unregistered tenant pages', () => {
        const cases: Array<[string, string, string]> = [
            ['/field/marketing', 'field.marketing', 'field'],
            ['/field/marketing/reviews', 'field.marketing', 'field'],
            ['/finance/inventory-reconciliation', 'finance.inventory-reconciliation', 'finance'],
            ['/finance/production-cost-recovery', 'finance.production-cost-recovery', 'finance'],
            ['/finance/reimbursements', 'finance.reimbursements', 'finance'],
            ['/findings', 'findings.inbox', 'findings'],
            ['/mobile/account', 'mobile.account', 'mobile'],
            ['/owner/hpp', 'owner.hpp', 'owner'],
            ['/production/maintenance', 'production.maintenance.list', 'production'],
            ['/production/maintenance/mt-1', 'production.maintenance.detail', 'production'],
            ['/production/maintenance/stock', 'production.maintenance.stock', 'production'],
            ['/production/material-orders', 'production.material-orders.list', 'production'],
            ['/production/material-orders/mo-1', 'production.material-orders.detail', 'production'],
            ['/production/packaging', 'production.packaging', 'production'],
            ['/sales/claims', 'sales.claims', 'sales'],
            ['/warehouse/internal-usage', 'warehouse.internal-usage.list', 'warehouse'],
            ['/warehouse/internal-usage/create', 'warehouse.internal-usage.create', 'warehouse'],
            ['/warehouse/internal-usage/iu-1', 'warehouse.internal-usage.detail', 'warehouse'],
        ];
        for (const [path, featureKey, moduleKey] of cases) {
            expect(resolveFeatureFromPath(path), path).toMatchObject({ featureKey, moduleKey });
        }
    });

    it('keeps mobile maintenance and material-order routes on their mobile keys', () => {
        expect(resolveFeatureFromPath('/production/mobile/maintenance/mt-1')?.featureKey).not.toMatch(/^production\.maintenance\./);
        expect(resolveFeatureFromPath('/production/mobile/material-orders')?.featureKey).not.toMatch(/^production\.material-orders\./);
    });

    it('has no duplicate feature keys in the registry', () => {
        const features = getAllRegisteredFeatures();
        const keys = features.map((f) => f.featureKey);
        const uniqueKeys = new Set(keys);
        expect(keys.length).toBe(uniqueKeys.size);
    });

    it('resolves static siblings ahead of their dynamic detail routes', () => {
        const cases: Array<[string, string]> = [
            ['/finance/returns/credits', 'finance.returns.credits'],
            ['/finance/returns/credits/cr-1', 'finance.returns.credits.detail'],
            ['/finance/returns/create', 'finance.returns.create'],
            ['/production/routings/processes', 'production.routings.processes'],
            ['/production/routings/rt-1', 'production.routings.detail'],
            ['/warehouse/maklon/returns/create', 'warehouse.maklon.returns.create'],
            ['/warehouse/maklon/returns/mr-1', 'warehouse.maklon.returns.detail'],
        ];
        for (const [path, featureKey] of cases) {
            expect(resolveFeatureFromPath(path)?.featureKey, path).toBe(featureKey);
        }
    });

    it('flags excluded paths so the tracker skips them entirely', () => {
        for (const path of ['/', '/error', '/admin', '/admin/usage-analytics', '/my', '/my/gaji', '/kiosk', '/login']) {
            expect(isExcludedPath(path), path).toBe(true);
        }
        for (const path of ['/sales/orders', '/sales/some-future-page', '/kiosk/jobs']) {
            expect(isExcludedPath(path), path).toBe(false);
        }
    });

    it('resolves employee portal pages only through the employee resolver', () => {
        const cases: Array<[string, string]> = [
            ['/my', 'my.home'],
            ['/my/absensi', 'my.attendance'],
            ['/my/produksi', 'my.production'],
            ['/my/gaji', 'my.payroll'],
            ['/my/gaji/', 'my.payroll'],
        ];
        for (const [path, featureKey] of cases) {
            expect(resolveEmployeePortalFeature(path), path).toMatchObject({ featureKey, moduleKey: 'my' });
            // next-auth tracker must never count /my under a User id
            expect(resolveFeatureFromPath(path), path).toBeNull();
        }
        expect(resolveEmployeePortalFeature('/my/login')).toBeNull();
        expect(resolveEmployeePortalFeature('/sales/orders')).toBeNull();
        expect(resolveEmployeePortalFeature('')).toBeNull();
    });

    describe('registry stays in sync with src/app pages', () => {
        const pagePaths = listAppPagePaths();

        it('finds the app pages', () => {
            expect(pagePaths.length).toBeGreaterThan(100);
        });

        it('maps every non-excluded page to a feature key', () => {
            const unmapped = pagePaths.filter(
                (path) => !isExcludedPath(path) && resolveFeatureFromPath(path) === null,
            );
            expect(unmapped).toEqual([]);
        });

        it('maps every employee portal page except login to an employee key', () => {
            const portalPages = pagePaths.filter(
                (path) => path === '/my' || path.startsWith('/my/'),
            );
            expect(portalPages.length).toBeGreaterThan(0);
            const unmapped = portalPages.filter(
                (path) => path !== '/my/login' && resolveEmployeePortalFeature(path) === null,
            );
            expect(unmapped).toEqual([]);
        });

        it('has no stale or shadowed entries: each key wins for at least one page', () => {
            const winners = new Set(
                pagePaths.flatMap((path) => [
                    resolveFeatureFromPath(path)?.featureKey,
                    resolveEmployeePortalFeature(path)?.featureKey,
                ]),
            );
            const neverResolved = getAllRegisteredFeatures()
                .map((feature) => feature.featureKey)
                .filter((featureKey) => !winners.has(featureKey));
            expect(neverResolved).toEqual([]);
        });
    });
});
