// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/mobile/admin' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

import { AdminMobileBottomNav } from '../admin-mobile-bottom-nav';

afterEach(cleanup);

describe('AdminMobileBottomNav decision marker', () => {
    it.each([
        ['/mobile/admin', 'Hari Ini'],
        ['/mobile/admin/attention', 'Perhatian'],
        ['/mobile/admin/insights', 'Insight'],
        ['/mobile/admin/ask', 'Tanya'],
    ])('marks only the current destination at %s', (pathname, label) => {
        nav.pathname = pathname;
        render(<AdminMobileBottomNav />);

        const navigation = screen.getByRole('navigation', {
            name: 'Navigasi Admin Mobile',
        });
        expect(navigation.className).toContain('bg-brand-navy-deep');

        const links = screen.getAllByRole('link');
        const currentLinks = links.filter(
            (link) => link.getAttribute('aria-current') === 'page',
        );
        expect(currentLinks).toHaveLength(1);
        expect(currentLinks[0].textContent).toBe(label);
        for (const link of links) {
            const hasGoldBar = link.querySelector('span.bg-brand-gold-light') !== null;
            expect(hasGoldBar).toBe(link === currentLinks[0]);
        }
    });
});
