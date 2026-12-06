// @vitest-environment jsdom

import { renderToString } from 'react-dom/server';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileWorkHeader } from '../MobileWorkHeader';

const nav = vi.hoisted(() => ({ pathname: '/field/sales' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const SALES_TITLES = [
    { prefix: '/field/sales', title: 'Kunjungan hari ini', exact: true },
    { prefix: '/field/sales/orders/create', title: 'Buat order' },
    { prefix: '/field/sales/orders', title: 'Order' },
];

const CLOCK_PATTERN = /\d{2}\.\d{2}/;

beforeEach(() => {
    nav.pathname = '/field/sales';
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T02:05:00Z'));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('MobileWorkHeader', () => {
    it('shows the who label in the top row', () => {
        render(<MobileWorkHeader who="Sales · Synthetic" titles={SALES_TITLES} />);
        expect(screen.getByText('Sales · Synthetic').tagName).toBe('SPAN');
    });

    it('picks the title of the first route that matches', () => {
        nav.pathname = '/field/sales/orders/create';
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.getByText('Buat order')).toBeTruthy();
        expect(screen.queryByText('Order')).toBeNull();
    });

    it('matches sub-routes by prefix', () => {
        nav.pathname = '/field/sales/orders/abc-123';
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.getByText('Order')).toBeTruthy();
    });

    it('matches exact entries only on the exact path', () => {
        nav.pathname = '/field/sales/visits';
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.queryByText('Kunjungan hari ini')).toBeNull();
    });

    it('uses the fallback title when no route matches', () => {
        nav.pathname = '/field/sales/unknown';
        render(
            <MobileWorkHeader
                who="Sales"
                titles={SALES_TITLES}
                fallbackTitle="Sales lapangan"
            />,
        );
        expect(screen.getByText('Sales lapangan')).toBeTruthy();
    });

    it('renders the route title as a paragraph, never as a heading', () => {
        nav.pathname = '/field/sales/orders';
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.queryByRole('heading')).toBeNull();
        expect(screen.getByText('Order').tagName).toBe('P');
    });

    it('uses the compact work title style by default', () => {
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        const title = screen.getByText('Kunjungan hari ini');
        expect(title.className).toContain('text-xl');
        expect(title.className).toContain('pb-3');
    });

    it('uses the larger decision title style with a subtitle line', () => {
        render(
            <MobileWorkHeader
                who="Marketing"
                titles={SALES_TITLES}
                tone="decision"
                subtitle="Tiga hal menunggu keputusan"
            />,
        );
        const title = screen.getByText('Kunjungan hari ini');
        expect(title.className).toContain('text-2xl');
        expect(title.className).toContain('leading-tight');
        expect(
            screen.getByText('Tiga hal menunggu keputusan').className,
        ).toContain('text-white/70');
    });

    it('renders actions beside the clock', () => {
        render(
            <MobileWorkHeader
                who="Sales"
                titles={SALES_TITLES}
                actions={<button type="button">Menu akun</button>}
            />,
        );
        expect(screen.getByRole('button', { name: 'Menu akun' })).toBeTruthy();
    });

    it('shows the Jakarta clock as HH.mm after mount', () => {
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.getByText('09.05').tagName).toBe('TIME');
    });

    it('shows midnight in Jakarta as 00.00', () => {
        vi.setSystemTime(new Date('2026-12-05T17:00:00Z'));
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.getByText('00.00')).toBeTruthy();
    });

    it('refreshes the clock every 30 seconds', () => {
        render(<MobileWorkHeader who="Sales" titles={SALES_TITLES} />);
        expect(screen.getByText('09.05')).toBeTruthy();

        vi.setSystemTime(new Date('2026-12-06T02:06:00Z'));
        act(() => {
            vi.advanceTimersByTime(30_000);
        });
        expect(screen.getByText('09.06')).toBeTruthy();
    });

    it('renders no clock on the server pass to avoid hydration mismatch', () => {
        const html = renderToString(
            <MobileWorkHeader who="Sales" titles={SALES_TITLES} />,
        );
        expect(html).not.toMatch(CLOCK_PATTERN);
        expect(html).toContain('Sales');
    });
});
