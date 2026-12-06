// @vitest-environment jsdom

import type { ReactElement, ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminMobileLayout from '../mobile/admin/layout';
import FinanceMobileLayout from '../finance/mobile/layout';
import HrdMobileLayout from '../hrd/mobile/layout';
import ProductionMobileLayout from '../production/mobile/layout';
import PurchasingMobileLayout from '../purchasing/mobile/layout';
import WarehouseMobileLayout from '../warehouse/mobile/layout';

const nav = vi.hoisted(() => ({ pathname: '/mobile/admin', canOperate: false }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('next/link', () => ({
    default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a {...props}>{children}</a>
    ),
}));
vi.mock('@/auth', () => ({
    auth: async () => ({
        user: { id: 'synthetic', name: 'Budi Contoh Saputra', role: 'PRODUCTION' },
    }),
}));
vi.mock('@/components/layout/mobile-account-menu-server', () => ({
    MobileAccountMenuServer: () => null,
}));
vi.mock('@/lib/mobile/mobile-portal-page-access', () => ({
    requireMobilePortalPageAccess: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/lib/mobile/mobile-access-policy', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/mobile/mobile-access-policy')>()),
    isMobileSupervisorOperator: () => nav.canOperate,
}));

type LayoutFn = (props: { children: ReactNode }) => Promise<ReactElement>;

const NOW = new Date('2026-12-06T03:00:00Z');

/** Evaluates the layout with only Date frozen, then renders the returned tree with real timers. */
async function renderAt(pathname: string, Layout: LayoutFn) {
    nav.pathname = pathname;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let tree: ReactElement;
    try {
        tree = await Layout({ children: <p>Konten halaman</p> });
    } finally {
        vi.useRealTimers();
    }
    render(tree);
}

beforeEach(() => {
    nav.canOperate = false;
});

afterEach(() => {
    cleanup();
});

describe('mobile portal decision headers', () => {
    it('labels the admin header with the role and date and titles the attention route', async () => {
        await renderAt('/mobile/admin/attention', AdminMobileLayout);
        expect(screen.getByText('Admin · Min, 6 Des')).toBeTruthy();
        expect(screen.getByText('Perhatian', { selector: 'p' })).toBeTruthy();
    });

    it.each([
        ['finance', FinanceMobileLayout, '/finance/mobile/tasks', 'Finance · Min, 6 Des', 'Faktur/Jurnal'],
        ['hrd', HrdMobileLayout, '/hrd/mobile/tasks', 'HRD · Min, 6 Des', 'Cuti & Izin'],
        ['purchasing', PurchasingMobileLayout, '/purchasing/mobile/tasks', 'Purchasing · Min, 6 Des', 'Tugas'],
    ])('%s header names the portal and titles its task route', async (_name, Layout, pathname, who, title) => {
        await renderAt(pathname, Layout);
        expect(screen.getByText(who)).toBeTruthy();
        expect(screen.getByText(title, { selector: 'p' })).toBeTruthy();
    });

    it('names the supervisor and shows the create-order action to operators', async () => {
        nav.canOperate = true;
        await renderAt('/production/mobile/tasks/new', ProductionMobileLayout);
        expect(screen.getByText('Supervisor produksi · Min, 6 Des')).toBeTruthy();
        expect(screen.getByText('Buat SPK', { selector: 'p' })).toBeTruthy();
        const createLink = screen.getByRole('link', { name: /Buat\s*SPK/ });
        expect(createLink.getAttribute('href')).toBe('/production/mobile/tasks/new');
        expect(createLink.className).toContain('bg-brand-teal');
        expect(createLink.className).not.toContain('indigo');
    });

    it('names the plant head and hides the create-order action from viewers', async () => {
        await renderAt('/production/mobile', ProductionMobileLayout);
        expect(screen.getByText('Kepala pabrik · Min, 6 Des')).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Buat\s*SPK/ })).toBeNull();
        expect(screen.getByText('Hari ini', { selector: 'p' })).toBeTruthy();
    });
});

describe('warehouse work header', () => {
    it('greets with the first name of the signed-in user and titles the opname route', async () => {
        await renderAt('/warehouse/mobile/opname', WarehouseMobileLayout);
        expect(screen.getByText('Gudang · Budi')).toBeTruthy();
        expect(screen.getByText('Opname', { selector: 'p' })).toBeTruthy();
    });
});
