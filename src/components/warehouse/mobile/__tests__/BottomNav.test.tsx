// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const pathname = '/warehouse/mobile/incoming';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import { WarehouseBottomNav } from '../WarehouseBottomNav';

describe('WarehouseBottomNav', () => {
    it('provides a safe-area-aware labeled nav with 60px touch targets', () => {
        render(<WarehouseBottomNav />);

        const nav = screen.getByRole('navigation', {
            name: 'Navigasi gudang mobile',
        });
        expect(nav.className).toContain('pb-[env(safe-area-inset-bottom)]');
        const links = screen.getAllByRole('link');
        expect(links).toHaveLength(4);
        for (const link of links) expect(link.className).toContain('min-h-[60px]');
        const currentLinks = links.filter(
            (link) => link.getAttribute('aria-current') === 'page',
        );
        expect(currentLinks).toHaveLength(1);
        expect(currentLinks[0]).toBe(screen.getByRole('link', { name: 'Terima' }));
    });

    it('highlights only the active tab with the teal pill', () => {
        render(<WarehouseBottomNav />);
        const links = screen.getAllByRole('link');
        const pills = links.map((link) => link.querySelector('span.rounded-full'));
        const activeIndex = links.findIndex(
            (link) => link.getAttribute('aria-current') === 'page',
        );
        pills.forEach((pill, index) => {
            expect(pill?.className.includes('bg-brand-teal/10')).toBe(index === activeIndex);
        });
    });
});
