// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageGroupTabs } from '../PageGroupTabs';
import { filterPageGroups } from '@/lib/navigation/page-groups';

const nav = vi.hoisted(() => ({ pathname: '/finance/rekap-hutang' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

describe('PageGroupTabs', () => {
    afterEach(cleanup);
    beforeEach(() => {
        nav.pathname = '/finance/rekap-hutang';
    });

    it('renders every granted tab and marks the current page', () => {
        render(<PageGroupTabs groups={filterPageGroups('finance', 'ALL')} />);
        expect(screen.getByRole('navigation', { name: 'Rekap Hutang & Piutang' })).toBeTruthy();
        expect(screen.getAllByRole('link')).toHaveLength(3);
        expect(screen.getByRole('link', { name: 'Rekap Hutang' }).getAttribute('aria-current')).toBe('page');
        expect(screen.getByRole('link', { name: 'Rekap Piutang' }).getAttribute('aria-current')).toBeNull();
    });

    it('omits tabs the user may not open', () => {
        render(
            <PageGroupTabs
                groups={filterPageGroups('finance', ['/finance/rekap-hutang', '/finance/rekap-piutang'])}
            />,
        );
        expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
            '/finance/rekap-hutang',
            '/finance/rekap-piutang',
        ]);
    });

    it('renders nothing outside group pages', () => {
        nav.pathname = '/finance/journals';
        const { container } = render(<PageGroupTabs groups={filterPageGroups('finance', 'ALL')} />);
        expect(container.innerHTML).toBe('');
    });
});
