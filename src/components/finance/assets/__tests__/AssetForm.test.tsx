// @vitest-environment jsdom

import {
    render,
    screen,
    fireEvent,
    waitFor,
    within,
} from '@testing-library/react';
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

// Radix Select does not open in jsdom: render its items inline and let a
// click on an item call onValueChange, like picking it would.
vi.mock('@/components/ui/select', async () => {
    const react = await import('react');
    const PickContext = react.createContext<(value: string) => void>(
        () => {},
    );
    return {
        Select: ({ onValueChange, value, children }: any) => (
            <PickContext.Provider value={onValueChange}>
                <div data-testid="select" data-value={value}>
                    {children}
                </div>
            </PickContext.Provider>
        ),
        SelectTrigger: ({ children }: any) => <div>{children}</div>,
        SelectValue: () => <span />,
        SelectContent: ({ children }: any) => <div>{children}</div>,
        SelectItem: ({ value, children }: any) => {
            const pick = react.useContext(PickContext);
            return (
                <button
                    type="button"
                    data-testid={`option-${value}`}
                    onClick={() => pick(value)}
                >
                    {children}
                </button>
            );
        },
    };
});

import { AssetForm } from '../AssetForm';

function account(id: string, name: string, extra: object = {}) {
    return {
        id,
        code: id,
        name,
        type: 'ASSET',
        category: 'FIXED_ASSET',
        isActive: true,
        parentId: null,
        ...extra,
    };
}

const ACCOUNTS = [
    account('kas', 'Kas', { category: 'CURRENT_ASSET' }),
    account('aset-mesin', 'Mesin Rafia'),
    account('aset-truk', 'Truk'),
    account('akum-mesin', 'Akum. Penyusutan Mesin Rafia'),
    account('akum-truk', 'Akum. Penyusutan Truk'),
    account('biaya-mesin', 'Biaya Penyusutan Mesin Rafia', {
        type: 'EXPENSE',
        category: 'COGS',
    }),
    account('biaya-truk', 'Biaya Penyusutan Truk', {
        type: 'EXPENSE',
        category: 'OPERATING_EXPENSE',
    }),
    account('aset-kantor', 'Peralatan Kantor Rafia'),
    account('akum-kantor', 'Akum. Penyusutan Peralatan Kantor Rafia'),
    account('biaya-kantor', 'Biaya Penyusutan Kantor Rafia', {
        type: 'EXPENSE',
        category: 'OPERATING_EXPENSE',
    }),
    account('biaya-kirim', 'Biaya Kirim', {
        type: 'EXPENSE',
        category: 'OPERATING_EXPENSE',
    }),
] as any[];

const LOCATIONS = [
    { id: 'loc-1', name: 'Gudang Utama' },
    { id: 'loc-2', name: 'Kantor' },
];

// Select order in the dialog: Lokasi, Akun Aset, Biaya Penyusutan, Akumulasi.
const [LOCATION_SELECT, ASSET_SELECT, EXPENSE_SELECT, ACCUMULATED_SELECT] = [
    0, 1, 2, 3,
];
const selectAt = (index: number) => screen.getAllByTestId('select')[index];
const optionIn = (index: number, value: string) =>
    within(selectAt(index)).getByTestId(`option-${value}`);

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
    assetAccountId: 'aset-mesin',
    depreciationAccountId: 'biaya-mesin',
    accumulatedDepreciationAccountId: 'akum-mesin',
    locationId: 'loc-2',
} as any;

function AccountsOnlyForm() {
    return <AssetForm accounts={ACCOUNTS} locations={LOCATIONS} />;
}

function openNewAssetDialog() {
    fireEvent.click(screen.getByRole('button', { name: /Tambah Aset/ }));
}

function fillNewAssetForm() {
    openNewAssetDialog();
    fireEvent.change(screen.getByLabelText('Kode Aset'), {
        target: { value: 'FA-0090' },
    });
    fireEvent.change(screen.getByLabelText('Nama Aset'), {
        target: { value: 'Mesin Extruder 2' },
    });
    fireEvent.change(screen.getByLabelText('Kategori'), {
        target: { value: 'Mesin' },
    });
    fireEvent.click(optionIn(ASSET_SELECT, 'aset-mesin'));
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
        render(<AssetForm accounts={ACCOUNTS} locations={LOCATIONS} />);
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
                assetAccountId: 'aset-mesin',
                depreciationAccountId: 'biaya-mesin',
                accumulatedDepreciationAccountId: 'akum-mesin',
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

    it('fills the suggested code and offers the unit count only when creating', () => {
        // Arrange
        render(
            <AssetForm
                accounts={ACCOUNTS}
                locations={LOCATIONS}
                suggestedAssetCode="FA-0090"
            />,
        );

        // Act
        openNewAssetDialog();

        // Assert
        expect(
            (screen.getByLabelText('Kode Aset') as HTMLInputElement).value,
        ).toBe('FA-0090');
        expect(screen.getByLabelText('Jumlah Unit')).toBeTruthy();
        expect(screen.getByText('Nilai Perolehan per unit')).toBeTruthy();
    });

    it('hides the unit count when editing', () => {
        // Arrange
        render(
            <AssetForm
                accounts={ACCOUNTS}
                locations={LOCATIONS}
                existingAsset={EXISTING_ASSET}
            />,
        );

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Ubah' }));

        // Assert
        expect(screen.queryByLabelText('Jumlah Unit')).toBeNull();
        expect(screen.getByText('Nilai Perolehan')).toBeTruthy();
    });

    it('previews the code range and total value for several units', () => {
        // Arrange
        render(
            <AssetForm
                accounts={ACCOUNTS}
                locations={LOCATIONS}
                suggestedAssetCode="FA-0090"
            />,
        );
        openNewAssetDialog();

        // Act
        fireEvent.change(screen.getByLabelText('Nilai Perolehan per unit'), {
            target: { value: '2000000' },
        });
        fireEvent.change(screen.getByLabelText('Jumlah Unit'), {
            target: { value: '3' },
        });

        // Assert
        const preview = screen.getByText(/Akan dibuat 3 aset/);
        expect(preview.textContent).toContain('FA-0090 s/d FA-0092');
        expect(preview.textContent).toContain('6.000.000');
    });

    it('sends the unit count and reports how many assets were created', async () => {
        // Arrange
        mockCreateAsset.mockResolvedValue({
            success: true,
            data: { count: 3 },
        });
        render(<AssetForm accounts={ACCOUNTS} locations={LOCATIONS} />);
        fillNewAssetForm();
        fireEvent.change(screen.getByLabelText('Jumlah Unit'), {
            target: { value: '3' },
        });

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockToastSuccess).toHaveBeenCalledWith(
                '3 aset berhasil dibuat.',
            ),
        );
        expect(mockCreateAsset).toHaveBeenCalledWith(
            expect.objectContaining({ assetCode: 'FA-0090', quantity: 3 }),
        );
    });

    it('lists only fitting accounts in each account select', () => {
        // Arrange
        render(<AccountsOnlyForm />);
        openNewAssetDialog();

        // Assert
        const asset = within(selectAt(ASSET_SELECT));
        expect(asset.queryByTestId('option-aset-mesin')).toBeTruthy();
        expect(asset.queryByTestId('option-akum-mesin')).toBeNull();
        expect(asset.queryByTestId('option-kas')).toBeNull();
        const expense = within(selectAt(EXPENSE_SELECT));
        expect(expense.queryByTestId('option-biaya-mesin')).toBeTruthy();
        expect(expense.queryByTestId('option-biaya-kirim')).toBeNull();
        const accumulated = within(selectAt(ACCUMULATED_SELECT));
        expect(accumulated.queryByTestId('option-akum-truk')).toBeTruthy();
        expect(accumulated.queryByTestId('option-biaya-truk')).toBeNull();
    });

    it('fills the paired accounts when the asset account has single matches', () => {
        // Arrange
        render(<AccountsOnlyForm />);
        openNewAssetDialog();

        // Act
        fireEvent.click(optionIn(ASSET_SELECT, 'aset-truk'));

        // Assert
        expect(selectAt(ASSET_SELECT).getAttribute('data-value')).toBe(
            'aset-truk',
        );
        expect(selectAt(EXPENSE_SELECT).getAttribute('data-value')).toBe(
            'biaya-truk',
        );
        expect(selectAt(ACCUMULATED_SELECT).getAttribute('data-value')).toBe(
            'akum-truk',
        );
    });

    it('does not overwrite a paired account the user already chose', () => {
        // Arrange
        render(<AccountsOnlyForm />);
        openNewAssetDialog();
        fireEvent.click(optionIn(EXPENSE_SELECT, 'biaya-mesin'));

        // Act
        fireEvent.click(optionIn(ASSET_SELECT, 'aset-truk'));

        // Assert
        expect(selectAt(EXPENSE_SELECT).getAttribute('data-value')).toBe(
            'biaya-mesin',
        );
        expect(selectAt(ACCUMULATED_SELECT).getAttribute('data-value')).toBe(
            'akum-truk',
        );
    });

    it('shows the saved location of an existing asset and saves a changed one', async () => {
        // Arrange
        mockUpdateAsset.mockResolvedValue({ success: true, data: undefined });
        render(
            <AssetForm
                accounts={ACCOUNTS}
                locations={LOCATIONS}
                existingAsset={EXISTING_ASSET}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Ubah' }));
        expect(selectAt(LOCATION_SELECT).getAttribute('data-value')).toBe(
            'loc-2',
        );

        // Act
        fireEvent.click(optionIn(LOCATION_SELECT, 'loc-1'));
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockUpdateAsset).toHaveBeenCalledWith(
                'fa-1',
                expect.objectContaining({ locationId: 'loc-1' }),
            ),
        );
        expect(mockUpdateAsset.mock.calls[0][1]).not.toHaveProperty(
            'quantity',
        );
    });

    it('sends an empty location when "Tanpa lokasi" is chosen', async () => {
        // Arrange
        mockUpdateAsset.mockResolvedValue({ success: true, data: undefined });
        render(
            <AssetForm
                accounts={ACCOUNTS}
                locations={LOCATIONS}
                existingAsset={EXISTING_ASSET}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Ubah' }));

        // Act
        fireEvent.click(optionIn(LOCATION_SELECT, '__none__'));
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        // Assert
        await waitFor(() =>
            expect(mockUpdateAsset).toHaveBeenCalledWith(
                'fa-1',
                expect.objectContaining({ locationId: '' }),
            ),
        );
    });

    it('warns that manual entry creates no purchase journal when creating', () => {
        // Arrange
        render(<AccountsOnlyForm />);

        // Act
        openNewAssetDialog();

        // Assert
        expect(
            screen.getByText('Input manual tidak membuat jurnal pembelian'),
        ).toBeTruthy();
        expect(screen.getByText(/gunakan PO → Penerimaan Barang/)).toBeTruthy();
    });

    it('does not show the manual entry warning when editing', () => {
        // Arrange
        render(
            <AssetForm accounts={ACCOUNTS} existingAsset={EXISTING_ASSET} />,
        );

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Ubah' }));

        // Assert
        expect(
            screen.queryByText('Input manual tidak membuat jurnal pembelian'),
        ).toBeNull();
    });

    it('fills the accounts of Peralatan Kantor Rafia by its distinctive words', () => {
        // Arrange
        render(<AccountsOnlyForm />);
        openNewAssetDialog();

        // Act
        fireEvent.click(optionIn(ASSET_SELECT, 'aset-kantor'));

        // Assert
        expect(selectAt(EXPENSE_SELECT).getAttribute('data-value')).toBe(
            'biaya-kantor',
        );
        expect(selectAt(ACCUMULATED_SELECT).getAttribute('data-value')).toBe(
            'akum-kantor',
        );
    });
});
