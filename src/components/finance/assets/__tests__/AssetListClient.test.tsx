// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';

const {
    mockToastSuccess,
    mockToastError,
    mockDeleteAsset,
    mockRunDepreciation,
    mockRouterRefresh,
} = vi.hoisted(() => ({
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockDeleteAsset: vi.fn(),
    mockRunDepreciation: vi.fn(),
    mockRouterRefresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: mockRouterRefresh }),
}));

vi.mock('sonner', () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
    },
}));

vi.mock('@/actions/finance/asset-actions', () => ({
    deleteAsset: (...args: unknown[]) => mockDeleteAsset(...args),
    runDepreciation: (...args: unknown[]) => mockRunDepreciation(...args),
}));

// The form has its own tests; keep it out of the list tests.
const formProps: { suggestedAssetCode?: string } = {};
vi.mock('../AssetForm', () => ({
    AssetForm: (props: { existingAsset?: unknown; suggestedAssetCode?: string }) => {
        if (!props.existingAsset) {
            formProps.suggestedAssetCode = props.suggestedAssetCode;
        }
        return null;
    },
}));

import { AssetListClient } from '../AssetListClient';

function makeAsset(
    id: string,
    assetCode: string,
    name: string,
    locationName: string | null = null,
) {
    return {
        id,
        assetCode,
        name,
        category: 'Mesin',
        purchaseDate: new Date('2026-01-10'),
        purchaseValue: 1000000,
        scrapValue: 0,
        usefulLifeMonths: 60,
        depreciationMethod: 'STRAIGHT_LINE',
        status: 'ACTIVE',
        assetAccountId: 'acc-1',
        depreciationAccountId: 'acc-1',
        accumulatedDepreciationAccountId: 'acc-1',
        locationId: null,
        createdAt: new Date('2026-01-10'),
        updatedAt: new Date('2026-01-10'),
        lastDepreciationDate: null,
        productVariantId: null,
        purchaseOrderId: null,
        goodsReceiptId: null,
        purchaseOrderItemId: null,
        locationName,
        assetAccount: {},
        accumDepreciationAccount: {},
        depreciationExpenseAccount: {},
    } as any;
}

const ASSET_A = makeAsset('fa-1', 'FA-0001', 'Mesin Extruder');

async function confirmDeleteFirstRow() {
    const row = screen.getByText('FA-0001').closest('tr') as HTMLElement;
    const buttons = row.querySelectorAll('button');
    fireEvent.click(buttons[buttons.length - 1]);
    fireEvent.click(await screen.findByRole('button', { name: 'Hapus' }));
}

describe('AssetListClient', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows assets from refreshed server data without a reload', () => {
        // Arrange
        const { rerender } = render(
            <AssetListClient initialAssets={[ASSET_A]} accounts={[]} />,
        );

        // Act
        rerender(
            <AssetListClient
                initialAssets={[
                    makeAsset('fa-2', 'FA-0090', 'Mesin Baru'),
                    ASSET_A,
                ]}
                accounts={[]}
            />,
        );

        // Assert
        expect(screen.getByText('FA-0090')).toBeTruthy();
        expect(screen.getByText('FA-0001')).toBeTruthy();
    });

    it('keeps the row and shows the error when delete is rejected', async () => {
        // Arrange
        mockDeleteAsset.mockResolvedValue({
            success: false,
            error: 'Gagal menghapus aset.',
            code: 'BUSINESS_RULE',
        });
        render(<AssetListClient initialAssets={[ASSET_A]} accounts={[]} />);

        // Act
        await confirmDeleteFirstRow();

        // Assert
        await waitFor(() =>
            expect(mockToastError).toHaveBeenCalledWith('Gagal menghapus aset.'),
        );
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.getByText('FA-0001')).toBeTruthy();
    });

    it('removes the row when delete succeeds', async () => {
        // Arrange
        mockDeleteAsset.mockResolvedValue({ success: true, data: undefined });
        render(<AssetListClient initialAssets={[ASSET_A]} accounts={[]} />);

        // Act
        await confirmDeleteFirstRow();

        // Assert
        await waitFor(() =>
            expect(mockToastSuccess).toHaveBeenCalledWith(
                'Aset berhasil dihapus.',
            ),
        );
        expect(screen.queryByText('FA-0001')).toBeNull();
    });

    it('shows the location column with the location name or a dash', () => {
        // Arrange
        const assets = [
            makeAsset('fa-1', 'FA-0001', 'Mesin Extruder', 'Gudang Utama'),
            makeAsset('fa-2', 'FA-0002', 'Kursi Kantor'),
        ];

        // Act
        render(<AssetListClient initialAssets={assets} accounts={[]} />);

        // Assert
        expect(screen.getByText('Lokasi')).toBeTruthy();
        const withLocation = screen.getByText('FA-0001').closest('tr');
        expect(withLocation?.textContent).toContain('Gudang Utama');
        const withoutLocation = screen.getByText('FA-0002').closest('tr');
        expect(withoutLocation?.textContent).not.toContain('Gudang');
    });

    it('suggests the next asset code from the existing codes', () => {
        // Arrange
        const assets = [
            makeAsset('fa-1', 'FA-0001', 'Mesin Extruder'),
            makeAsset('fa-2', 'FA-0089', 'Kursi Kantor'),
        ];

        // Act
        render(<AssetListClient initialAssets={assets} accounts={[]} />);

        // Assert
        expect(formProps.suggestedAssetCode).toBe('FA-0090');
    });

    it('shows the missed depreciation warning above the KPI cards', () => {
        // Arrange
        const missedMonths = [
            {
                year: 2026,
                month: 11,
                assetCount: 1,
                total: 16667,
                isPeriodOpen: true,
            },
        ];

        // Act
        render(
            <AssetListClient
                initialAssets={[ASSET_A]}
                accounts={[]}
                missedMonths={missedMonths}
            />,
        );

        // Assert
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain(
            '1 bulan penyusutan belum dibukukan',
        );
        expect(
            alert.compareDocumentPosition(screen.getByText('Total Aset')) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
    });

    describe('book value summary', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-12-21T05:00:00Z'));
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('uses the depreciation schedule (purchase month counts as month 1)', () => {
            // Arrange: Jan..Dec 2026 = 12 of 60 months -> 1.000.000 - 200.000
            render(<AssetListClient initialAssets={[ASSET_A]} accounts={[]} />);

            // Assert
            expect(screen.getByText(/800\.000/)).toBeTruthy();
        });

        it('stops at the scrap value once the useful life has ended', () => {
            // Arrange
            const finished = {
                ...makeAsset('fa-9', 'FA-0009', 'Kursi Lama'),
                purchaseDate: new Date('2024-01-10'),
                purchaseValue: 1000000,
                scrapValue: 100000,
                usefulLifeMonths: 12,
            };

            // Act
            render(<AssetListClient initialAssets={[finished]} accounts={[]} />);

            // Assert: book value = scrap value, not lower
            expect(screen.getByText(/100\.000/)).toBeTruthy();
        });
    });

    describe('Jalankan Depresiasi', () => {
        it('shows the action message and refreshes from the server without editing rows', async () => {
            // Arrange
            const message =
                'Penyusutan diproses untuk 1 aset; 2 aset dilewati (umur manfaat habis/belum diperoleh).';
            mockRunDepreciation.mockResolvedValue({
                success: true,
                data: { count: 1, skipped: 2, message },
            });
            render(<AssetListClient initialAssets={[ASSET_A]} accounts={[]} />);

            // Act
            fireEvent.click(
                screen.getByRole('button', { name: /Jalankan Depresiasi/ }),
            );

            // Assert
            await waitFor(() =>
                expect(mockToastSuccess).toHaveBeenCalledWith(message),
            );
            expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
            // Not marked as depreciated locally: the server decides who was skipped.
            expect(
                screen.getByText('Terdepresiasi').parentElement?.parentElement
                    ?.textContent,
            ).toBe('Terdepresiasi0dari 1 aset');
        });

        it('shows the error and does not refresh when the run fails', async () => {
            // Arrange
            mockRunDepreciation.mockResolvedValue({
                success: false,
                error: 'Gagal memproses',
                code: 'BUSINESS_RULE',
            });
            render(<AssetListClient initialAssets={[ASSET_A]} accounts={[]} />);

            // Act
            fireEvent.click(
                screen.getByRole('button', { name: /Jalankan Depresiasi/ }),
            );

            // Assert
            await waitFor(() =>
                expect(mockToastError).toHaveBeenCalledWith('Gagal memproses'),
            );
            expect(mockRouterRefresh).not.toHaveBeenCalled();
            expect(mockToastSuccess).not.toHaveBeenCalled();
        });
    });
});
