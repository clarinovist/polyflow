// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WarehouseMobileDashboard } from '@/actions/dashboard/warehouse-mobile-dashboard';
import { WarehouseMobileHomeClient } from '../WarehouseMobileHomeClient';

vi.mock('@/components/mobile', () => ({
    MobileDataFreshness: () => null,
}));
afterEach(cleanup);

const available = <T,>(data: T) => ({ status: 'AVAILABLE' as const, data });
const baseData: WarehouseMobileDashboard = {
    generatedAt: '2026-12-06T03:00:00Z',
    loads: available({ loading: 0, pending: 0 }),
    receiving: available({ receivable: 1 }),
    materialQueue: available({ count: 0 }),
    todayShipped: available({ count: 0 }),
    todayReceived: available({ count: 0 }),
    todayMaterialIssues: available({ count: 0 }),
    loadingAttention: available({ total: 0, returned: 0, items: [] }),
    openOpname: available({ count: 0 }),
    nextIncoming: available({
        orderNumber: 'PO-001',
        supplierName: 'Supplier A',
        expectedDate: '2026-12-10T00:00:00.000Z',
        itemCount: 4,
    }),
    materialCover: available({
        items: [
            {
                productVariantId: 'v1',
                name: 'Bahan A',
                skuCode: 'SKU-A',
                unit: 'KG',
                stockQuantity: 2,
                dailyConsumption: 1,
                daysOfCover: 2,
            },
        ],
    }),
    links: {
        outgoing: null,
        incoming: '/warehouse/mobile/incoming',
        opname: null,
    },
};

describe('WarehouseMobileHomeClient supply facts', () => {
    it('shows the nearest incoming PO with number, supplier, planned date and item count', () => {
        render(<WarehouseMobileHomeClient data={baseData} />);

        expect(screen.getByText('PO-001')).toBeTruthy();
        expect(screen.getByText('Supplier A')).toBeTruthy();
        expect(screen.getByText(/Rencana/)).toBeTruthy();
        expect(screen.getByText(/4 item/)).toBeTruthy();
    });

    it('hides the next incoming PO when the incoming link is not permitted', () => {
        render(
            <WarehouseMobileHomeClient
                data={{
                    ...baseData,
                    links: { ...baseData.links, incoming: null },
                    nextIncoming: { status: 'HIDDEN', data: null },
                }}
            />,
        );

        expect(screen.queryByText('PO-001')).toBeNull();
    });

    it('states that the planned date is missing instead of inventing one', () => {
        render(
            <WarehouseMobileHomeClient
                data={{
                    ...baseData,
                    nextIncoming: available({
                        orderNumber: 'PO-002',
                        supplierName: 'Supplier B',
                        expectedDate: null,
                        itemCount: 1,
                    }),
                }}
            />,
        );

        expect(screen.getByText(/Tanggal rencana belum diisi/)).toBeTruthy();
    });

    it('renders the material cover list with its estimate caption', () => {
        render(<WarehouseMobileHomeClient data={baseData} />);

        expect(screen.getByText('Bahan A')).toBeTruthy();
        expect(screen.getByText(/Perkiraan/)).toBeTruthy();
        expect(screen.getByText('±2 hari')).toBeTruthy();
    });

    it('marks material cover unavailable without showing zero days', () => {
        render(
            <WarehouseMobileHomeClient
                data={{ ...baseData, materialCover: { status: 'UNAVAILABLE', data: null } }}
            />,
        );

        expect(screen.getByText(/Bahan hampir habis tidak tersedia/)).toBeTruthy();
        expect(screen.queryByText('Bahan A')).toBeNull();
    });
});
