// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const state = vi.hoisted(() => ({ path: '/sales/orders/create' }));
vi.mock('next/navigation', () => ({ usePathname: () => state.path, useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/layout/sidebar-collapse-context', () => ({ useSidebarCollapse: () => ({ isCollapsed: false }) }));
vi.mock('@/components/layout/admin-back-button', () => ({ AdminBackButton: () => null }));
vi.mock('@/components/layout/portal-sidebar-base', () => ({ PortalSidebarBase: ({ children, assistantSlots, assistantSlotPrefix }: { children: ReactNode; assistantSlots: boolean; assistantSlotPrefix: string }) => <nav data-assistant={assistantSlots ? assistantSlotPrefix : undefined}>{children}</nav> }));
import { SalesSidebar } from '../sales-sidebar';
afterEach(cleanup);
describe('sales navigation refresh', () => {
    it.each(['/sales/orders/create', '/sales/delivery-schedules/fixture'])('highlights only the relevant entry at %s and keeps quotation pipeline', (path) => {
        state.path = path;
        render(<SalesSidebar user={{}} permissions="ALL" />);
        expect(screen.queryByRole('link', { name: 'Penawaran' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Pipeline Penawaran' })).toBeTruthy();
        const dashboard = screen.getByRole('link', { name: 'Papan Sales' });
        expect(dashboard.className).not.toContain('nav-active-marker');
        const active = screen.getAllByRole('link').filter((link) => link.className.includes('nav-active-marker'));
        expect(active).toHaveLength(1);
        expect(active[0].getAttribute('href')).toBe(path.includes('delivery-schedules') ? '/sales/delivery-schedules' : '/sales/orders');
        expect(screen.getByRole('navigation').getAttribute('data-assistant')).toBe('sales');
    });

    it('shows rarely used reports as one grouped entry that stays active on every member', () => {
        state.path = '/sales/reports/commission';
        render(<SalesSidebar user={{}} permissions="ALL" />);
        const grouped = screen.getByRole('link', { name: 'Laporan Sales' });
        expect(grouped.getAttribute('href')).toBe('/sales/reports/sales-performance');
        expect(grouped.className).toContain('nav-active-marker');
        expect(screen.queryByRole('link', { name: 'Laporan Margin' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Pengaturan Sales' }).getAttribute('href')).toBe('/sales/routes');
    });

    it('keeps the original entry when only one report is granted', () => {
        state.path = '/sales/reports/customer-activity';
        render(<SalesSidebar user={{}} permissions={['/sales/reports/customer-activity']} />);
        expect(screen.getByRole('link', { name: 'Aktivitas Customer' }).getAttribute('href')).toBe('/sales/reports/customer-activity');
        expect(screen.queryByRole('link', { name: 'Laporan Sales' })).toBeNull();
    });
});
