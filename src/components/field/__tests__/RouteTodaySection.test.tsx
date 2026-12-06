// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteTodaySection } from '../RouteTodaySection';

const BUSINESS_DATE = '2026-12-06';
const STORAGE_KEY = `today_journey_plan_${BUSINESS_DATE}`;

type FixtureStatus = 'PENDING' | 'VISITING' | 'COMPLETED';
type FixtureStop = { customerId: string; name: string; status: FixtureStatus };

const ROUTE_STOPS: readonly FixtureStop[] = [
    { customerId: 'cust-a', name: 'Toko Alfa', status: 'PENDING' },
    { customerId: 'cust-b', name: 'Toko Beta', status: 'COMPLETED' },
    { customerId: 'cust-c', name: 'Toko Gamma', status: 'VISITING' },
];

function makeRoutePlan(stops: readonly FixtureStop[]) {
    return {
        id: 'route-1',
        date: BUSINESS_DATE,
        status: 'PUBLISHED',
        items: stops.map((stop, index) => ({
            id: `route-item-${stop.customerId}`,
            customerId: stop.customerId,
            sortOrder: index + 1,
            status: stop.status,
            customer: {
                id: stop.customerId,
                name: stop.name,
                code: `KODE-${index + 1}`,
                city: 'Kota Contoh',
            },
        })),
    };
}

function createMemoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
            values.set(key, value);
        },
        removeItem: (key: string) => {
            values.delete(key);
        },
        clear: () => {
            values.clear();
        },
        key: (index: number) => Array.from(values.keys())[index] ?? null,
        get length() {
            return values.size;
        },
    } as unknown as Storage;
}

beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('RouteTodaySection', () => {
    it('shows completed count over total with a progress bar', () => {
        // Arrange
        const routePlan = makeRoutePlan(ROUTE_STOPS);

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={routePlan}
                activeCustomers={[]}
            />,
        );

        // Assert
        expect(screen.getByText('1 / 3')).toBeTruthy();
        const bar = screen.getByRole('progressbar');
        expect(bar.getAttribute('aria-valuenow')).toBe('33');
    });

    it('offers a check-in link to the customer page for a pending stop', () => {
        // Arrange
        const routePlan = makeRoutePlan(ROUTE_STOPS);

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={routePlan}
                activeCustomers={[]}
            />,
        );

        // Assert
        const link = screen.getByRole('link', { name: 'Check-in di lokasi' });
        expect(link.getAttribute('href')).toBe('/field/sales/customers/cust-a');
    });

    it('marks a completed stop as Selesai and links to its customer', () => {
        // Arrange
        const routePlan = makeRoutePlan(ROUTE_STOPS);

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={routePlan}
                activeCustomers={[]}
            />,
        );

        // Assert
        expect(screen.getByText('Selesai')).toBeTruthy();
        const link = screen.getByRole('link', { name: 'Lihat customer' });
        expect(link.getAttribute('href')).toBe('/field/sales/customers/cust-b');
    });

    it('shows a visiting stop with a continue link', () => {
        // Arrange
        const routePlan = makeRoutePlan(ROUTE_STOPS);

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={routePlan}
                activeCustomers={[]}
            />,
        );

        // Assert
        expect(screen.getByText('Sedang dikunjungi')).toBeTruthy();
        const link = screen.getByRole('link', { name: 'Lanjutkan kunjungan' });
        expect(link.getAttribute('href')).toBe('/field/sales/customers/cust-c');
    });

    it('shows the empty state when customers exist but no route is set', () => {
        // Arrange
        const activeCustomers = [
            { id: 'cust-z', name: 'Toko Zeta', code: null, city: null },
        ];

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={null}
                activeCustomers={activeCustomers}
            />,
        );

        // Assert
        expect(screen.getByText('Belum ada rute dari admin')).toBeTruthy();
        expect(screen.queryByRole('progressbar')).toBeNull();
    });

    it('renders nothing when there is no route and no active customer', () => {
        // Arrange / Act
        const { container } = render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={null}
                activeCustomers={[]}
            />,
        );

        // Assert
        expect(container.firstChild).toBeNull();
    });

    it('falls back to the stored plan when the server sends no route', () => {
        // Arrange
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify([
                {
                    id: 'cust-d',
                    name: 'Toko Delta',
                    code: 'KODE-D',
                    city: null,
                    status: 'PENDING',
                },
            ]),
        );

        // Act
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={null}
                activeCustomers={[]}
            />,
        );

        // Assert
        expect(screen.getByText('Toko Delta')).toBeTruthy();
        const link = screen.getByRole('link', { name: 'Check-in di lokasi' });
        expect(link.getAttribute('href')).toBe('/field/sales/customers/cust-d');
    });
});

describe('RouteTodaySection receivable chips', () => {
    function renderWithReceivables(
        routeReceivables: Array<{ customerId: string; openInvoiceCount: number; remainingAmount: number | null }> | null,
    ) {
        render(
            <RouteTodaySection
                businessDate={BUSINESS_DATE}
                routePlan={makeRoutePlan(ROUTE_STOPS)}
                activeCustomers={[]}
                routeReceivables={routeReceivables}
            />,
        );
    }

    it('shows open invoice count and remaining balance when prices are visible', () => {
        renderWithReceivables([
            { customerId: 'cust-a', openInvoiceCount: 2, remainingAmount: 1250000 },
        ]);

        expect(screen.getByText(/Piutang 2 nota/)).toBeTruthy();
        expect(screen.getByText(/1\.250\.000/)).toBeTruthy();
    });

    it('shows only the invoice count when prices are hidden', () => {
        renderWithReceivables([
            { customerId: 'cust-a', openInvoiceCount: 3, remainingAmount: null },
        ]);

        expect(screen.getByText('Piutang 3 nota')).toBeTruthy();
        expect(screen.queryByText(/Rp/)).toBeNull();
    });

    it('shows no receivable chip for stops without open invoices or when receivables are unavailable', () => {
        renderWithReceivables([]);
        expect(screen.queryByText(/Piutang/)).toBeNull();
        cleanup();

        renderWithReceivables(null);
        expect(screen.queryByText(/Piutang/)).toBeNull();
    });
});
