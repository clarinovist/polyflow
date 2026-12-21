// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const { mockToastSuccess, mockToastError, mockCreateAsset, mockUpdateAsset } =
    vi.hoisted(() => ({
        mockToastSuccess: vi.fn(),
        mockToastError: vi.fn(),
        mockCreateAsset: vi.fn(),
        mockUpdateAsset: vi.fn(),
    }));

vi.mock('sonner', () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
    },
}));

vi.mock('@/actions/finance/asset-actions', () => ({
    createAsset: (...args: unknown[]) => mockCreateAsset(...args),
    updateAsset: (...args: unknown[]) => mockUpdateAsset(...args),
}));

// Radix Select does not open in jsdom; each select picks one account.
vi.mock('@/components/ui/select', () => ({
    Select: ({ onValueChange, children }: any) => (
        <div>
            <button
                type="button"
                data-testid="account-pick"
                onClick={() => onValueChange('acc-1')}
            >
                Pilih akun
            </button>
            {children}
        </div>
    ),
    SelectTrigger: ({ children }: any) => <div>{children}</div>,
    SelectValue: () => <span />,
    SelectContent: ({ children }: any) => <div>{children}</div>,
    SelectItem: ({ children }: any) => <div>{children}</div>,
}));

import { AssetForm } from '../AssetForm';

const ACCOUNTS = [{ id: 'acc-1', code: '1-213b', name: 'Mesin' }] as any[];

const EXISTING_ASSET = {
    id: 'fa-1',
    assetCode: 'FA-0001',
    name: 'Mesin Extruder',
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
} as any;

function fillNewAssetForm() {
    fireEvent.click(screen.getByRole('button', { name: /Tambah Aset/ }));
    fireEvent.change(screen.getByLabelText('Kode Aset'), {
        target: { value: 'FA-0090' },
    });
    fireEvent.change(screen.getByLabelText('Nama Aset'), {
        target: { value: 'Mesin Extruder 2' },
    });
    fireEvent.change(screen.getByLabelText('Kategori'), {
        target: { value: 'Mesin' },
    });
    for (const pick of screen.getAllByTestId('account-pick')) {
        fireEvent.click(pick);
    }
}

describe('AssetForm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows the server error and keeps the dialog open when create is rejected', async () => {
        // Arrange
        mockCreateAsset.mockResolvedValue({
            success: false,
            error: 'Data dengan kode aset yang sama sudah ada. Gunakan nilai lain.',
            code: 'CONFLICT',
        });
        render(<AssetForm accounts={ACCOUNTS} />);
        fillNewAssetForm();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockToastError).toHaveBeenCalledWith(
                'Data dengan kode aset yang sama sudah ada. Gunakan nilai lain.',
            ),
        );
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(screen.getByText('Aset Tetap Baru')).toBeTruthy();
    });

    it('reports success and closes the dialog when create succeeds', async () => {
        // Arrange
        mockCreateAsset.mockResolvedValue({ success: true, data: undefined });
        const onSuccess = vi.fn();
        render(<AssetForm accounts={ACCOUNTS} onSuccess={onSuccess} />);
        fillNewAssetForm();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockToastSuccess).toHaveBeenCalledWith(
                'Aset berhasil dibuat.',
            ),
        );
        expect(mockCreateAsset).toHaveBeenCalledWith(
            expect.objectContaining({
                assetCode: 'FA-0090',
                assetAccountId: 'acc-1',
                depreciationAccountId: 'acc-1',
                accumulatedDepreciationAccountId: 'acc-1',
            }),
        );
        expect(mockToastError).not.toHaveBeenCalled();
        expect(onSuccess).toHaveBeenCalled();
        await waitFor(() =>
            expect(screen.queryByText('Aset Tetap Baru')).toBeNull(),
        );
    });

    it('shows the server error when an update is rejected', async () => {
        // Arrange
        mockUpdateAsset.mockResolvedValue({
            success: false,
            error: 'Unauthorized: Mutasi finance hanya untuk admin atau finance.',
            code: 'BUSINESS_RULE',
        });
        render(<AssetForm accounts={ACCOUNTS} existingAsset={EXISTING_ASSET} />);
        fireEvent.click(screen.getByRole('button', { name: 'Ubah' }));

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockToastError).toHaveBeenCalledWith(
                'Unauthorized: Mutasi finance hanya untuk admin atau finance.',
            ),
        );
        expect(mockUpdateAsset).toHaveBeenCalledWith(
            'fa-1',
            expect.objectContaining({ assetCode: 'FA-0001' }),
        );
        expect(mockToastSuccess).not.toHaveBeenCalled();
    });
});
