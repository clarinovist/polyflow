// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const { mockToastSuccess, mockToastError, mockDeleteAsset } = vi.hoisted(
    () => ({
        mockToastSuccess: vi.fn(),
        mockToastError: vi.fn(),
        mockDeleteAsset: vi.fn(),
    }),
);

vi.mock('sonner', () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
    },
}));

vi.mock('@/actions/finance/asset-actions', () => ({
    deleteAsset: (...args: unknown[]) => mockDeleteAsset(...args),
    runDepreciation: vi.fn(),
}));

// The form has its own tests; keep it out of the list tests.
vi.mock('../AssetForm', () => ({
    AssetForm: () => null,
}));

import { AssetListClient } from '../AssetListClient';

function makeAsset(id: string, assetCode: string, name: string) {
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
});
