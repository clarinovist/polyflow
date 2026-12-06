// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/field/sales/orders' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('@/lib/auth/permission-match', () => ({ canSeeNavHref: () => true }));

import { FieldBottomNav } from '../FieldBottomNav';

afterEach(cleanup);

function renderAt(pathname: string, badges?: Parameters<typeof FieldBottomNav>[0]['badges']) {
    nav.pathname = pathname;
    render(<FieldBottomNav permissions="ALL" badges={badges} />);
    return screen.getAllByRole('link');
}

function currentLabels(links: HTMLElement[]) {
    return links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.textContent);
}

describe('FieldBottomNav', () => {
    it('shows four sales tabs with large touch targets inside the labelled navigation', () => {
        const links = renderAt('/field/sales/orders');

        const navigation = screen.getByRole('navigation', {
            name: 'Navigasi sales lapangan',
        });
        expect(navigation.className).toContain('pb-[env(safe-area-inset-bottom)]');
        expect(links.map((link) => link.textContent)).toEqual([
            'Kunjungan',
            'Order',
            'Tagih',
            'Stok',
        ]);
        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            '/field/sales',
            '/field/sales/orders',
            '/field/sales/collection',
            '/field/sales/stock',
        ]);
        for (const link of links) expect(link.className).toContain('min-h-[60px]');
    });

    it('marks Order active on the orders route', () => {
        const links = renderAt('/field/sales/orders');
        expect(currentLabels(links)).toEqual(['Order']);
    });

    it.each([
        '/field/sales',
        '/field/sales/customers/abc',
        '/field/sales/visits',
        '/field/sales/claims',
    ])('marks Kunjungan active on %s', (pathname) => {
        const links = renderAt(pathname);
        expect(currentLabels(links)).toEqual(['Kunjungan']);
    });

    it.each(['/field/sales/collection', '/field/sales/receivables'])(
        'marks Tagih active on %s',
        (pathname) => {
            const links = renderAt(pathname);
            expect(currentLabels(links)).toEqual(['Tagih']);
        },
    );

    it('does not treat Kunjungan as active on unrelated sales routes', () => {
        const links = renderAt('/field/sales/orders/create');
        expect(currentLabels(links)).toEqual(['Order']);
    });

    it('shows the stock badge with its count inside the Stok tab', () => {
        const links = renderAt('/field/sales/orders', { stock: 3 });
        const stockLink = links.find((link) => link.textContent?.includes('Stok'));
        const badge = screen.getByText('3');
        expect(stockLink?.contains(badge)).toBe(true);
        expect(badge.className).toContain('bg-kiosk-stop');
        expect(badge.className).toContain('text-white');
    });
});
