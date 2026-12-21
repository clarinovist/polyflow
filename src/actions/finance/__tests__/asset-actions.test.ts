import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { BusinessRuleError } from '@/lib/errors/errors';

const {
    mockCreate,
    mockDelete,
    mockUpdate,
    mockTransaction,
    mockFindUnique,
    mockJournalFindFirst,
    mockRunWithSummary,
    mockRequireMutation,
} = vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockDelete: vi.fn(),
    mockUpdate: vi.fn(),
    mockTransaction: vi.fn(),
    mockFindUnique: vi.fn(),
    mockJournalFindFirst: vi.fn(),
    mockRunWithSummary: vi.fn(),
    mockRequireMutation: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: unknown) => fn,
}));

vi.mock('@/lib/auth/finance-access', () => ({
    requireFinanceAccess: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
    requireFinanceMutation: mockRequireMutation,
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        fixedAsset: {
            create: mockCreate,
            delete: mockDelete,
            update: mockUpdate,
            findUnique: mockFindUnique,
        },
        journalEntry: { findFirst: mockJournalFindFirst },
        $transaction: mockTransaction,
    },
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/finance/fixed-asset-service', () => ({
    FixedAssetService: {
        runDepreciation: vi.fn(),
        runDepreciationWithSummary: mockRunWithSummary,
    },
}));

import {
    createAsset,
    deleteAsset,
    runDepreciation,
    updateAsset,
} from '../asset-actions';

const VALID_ASSET = {
    name: 'Mesin Extruder 2',
    assetCode: 'FA-0001',
    category: 'Mesin',
    purchaseDate: new Date('2026-12-01'),
    purchaseValue: 1000000,
    scrapValue: 0,
    usefulLifeMonths: 60,
    depreciationMethod: 'STRAIGHT_LINE',
    status: 'ACTIVE' as const,
    assetAccountId: 'acc-1',
    depreciationAccountId: 'acc-2',
    accumulatedDepreciationAccountId: 'acc-3',
};

function uniqueViolation(target: string[]) {
    return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target },
    });
}

describe('asset-actions error reporting', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockRequireMutation.mockResolvedValue({ user: { id: 'u1' } });
        mockFindUnique.mockResolvedValue({ goodsReceiptId: null });
        mockJournalFindFirst.mockResolvedValue(null);
        // Interactive transaction: run the callback against the same mocks.
        mockTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
            fn({ fixedAsset: { create: mockCreate } }),
        );
    });

    it('createAsset reports a duplicate asset code in Indonesian', async () => {
        // Arrange
        mockCreate.mockRejectedValue(uniqueViolation(['assetCode']));

        // Act
        const result = await createAsset(VALID_ASSET);

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: 'Data dengan kode aset yang sama sudah ada. Gunakan nilai lain.',
        });
    });

    it('createAsset returns the validation message for invalid input', async () => {
        // Act
        const result = await createAsset({ ...VALID_ASSET, assetAccountId: '' });

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: 'Akun aset wajib dipilih',
        });
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('createAsset hides unexpected errors behind a generic message', async () => {
        // Arrange
        mockCreate.mockRejectedValue(new Error('connection reset'));

        // Act
        const result = await createAsset(VALID_ASSET);

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: 'Gagal menyimpan aset. Periksa kembali isian.',
        });
    });

    it('createAsset succeeds with valid input', async () => {
        // Arrange
        mockCreate.mockResolvedValue({ id: 'fa-1' });

        // Act
        const result = await createAsset(VALID_ASSET);

        // Assert
        expect(result).toEqual({ success: true, data: { count: 1 } });
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                assetCode: 'FA-0001',
                status: 'ACTIVE',
            }),
        });
    });

    it('createAsset creates one card per unit with sequential codes in one transaction', async () => {
        // Arrange
        mockCreate.mockResolvedValue({ id: 'fa' });

        // Act
        const result = await createAsset({
            ...VALID_ASSET,
            assetCode: 'FA-0090',
            quantity: 3,
        });

        // Assert
        expect(result).toEqual({ success: true, data: { count: 3 } });
        expect(mockTransaction).toHaveBeenCalledTimes(1);
        expect(
            mockCreate.mock.calls.map(([arg]) => arg.data.assetCode),
        ).toEqual(['FA-0090', 'FA-0091', 'FA-0092']);
        for (const [arg] of mockCreate.mock.calls) {
            expect(arg.data).not.toHaveProperty('quantity');
            expect(arg.data.purchaseValue).toBe(1000000);
        }
    });

    it.each([0, 51, 1.5, -2])(
        'createAsset rejects quantity %s without writing anything',
        async (quantity) => {
            // Act
            const result = await createAsset({ ...VALID_ASSET, quantity });

            // Assert
            expect(result).toMatchObject({
                success: false,
                error: 'Jumlah unit harus bilangan bulat 1 sampai 50',
            });
            expect(mockTransaction).not.toHaveBeenCalled();
            expect(mockCreate).not.toHaveBeenCalled();
        },
    );

    it('createAsset reports a duplicate code raised midway through a batch', async () => {
        // Arrange
        mockCreate
            .mockResolvedValueOnce({ id: 'fa-1' })
            .mockRejectedValueOnce(uniqueViolation(['assetCode']));

        // Act
        const result = await createAsset({ ...VALID_ASSET, quantity: 3 });

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: 'Data dengan kode aset yang sama sudah ada. Gunakan nilai lain.',
        });
        expect(mockCreate).toHaveBeenCalledTimes(2);
    });

    it('createAsset stores the chosen location', async () => {
        // Arrange
        mockCreate.mockResolvedValue({ id: 'fa-1' });

        // Act
        await createAsset({ ...VALID_ASSET, locationId: 'loc-1' });

        // Assert
        expect(mockCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({ locationId: 'loc-1' }),
        });
    });

    it('createAsset stores no location when the form leaves it empty', async () => {
        // Arrange
        mockCreate.mockResolvedValue({ id: 'fa-1' });

        // Act
        await createAsset({ ...VALID_ASSET, locationId: '' });

        // Assert
        expect(mockCreate.mock.calls[0][0].data.locationId).toBeUndefined();
    });

    it('updateAsset saves the location and clears it for an empty choice', async () => {
        // Arrange
        mockUpdate.mockResolvedValue({ id: 'fa-1' });

        // Act
        await updateAsset('fa-1', { locationId: 'loc-2' });
        await updateAsset('fa-1', { locationId: '' });
        await updateAsset('fa-1', { name: 'Mesin Baru' });

        // Assert
        expect(mockUpdate.mock.calls[0][0].data.locationId).toBe('loc-2');
        expect(mockUpdate.mock.calls[1][0].data.locationId).toBeNull();
        expect(mockUpdate.mock.calls[2][0].data).not.toHaveProperty(
            'locationId',
        );
    });

    it('deleteAsset hides unexpected errors behind its own message', async () => {
        // Arrange
        mockDelete.mockRejectedValue(new Error('boom'));

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: 'Gagal menghapus aset.',
        });
    });

    it('deleteAsset removes an asset without journals', async () => {
        // Arrange
        mockDelete.mockResolvedValue({ id: 'fa-1' });

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toEqual({ success: true, data: undefined });
        expect(mockDelete).toHaveBeenCalledWith({ where: { id: 'fa-1' } });
        expect(mockJournalFindFirst).toHaveBeenCalledWith({
            where: { referenceId: 'fa-1', status: 'POSTED' },
            select: { id: true },
        });
    });

    it('deleteAsset is blocked by a POSTED journal for the asset', async () => {
        // Arrange
        mockJournalFindFirst.mockResolvedValue({ id: 'je-1' });

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: expect.stringContaining('sudah punya jurnal'),
        });
        expect(mockDelete).not.toHaveBeenCalled();
    });

    it('deleteAsset ignores VOIDED journals (only POSTED ones block)', async () => {
        // Arrange: the lookup is filtered to POSTED, so a voided-only asset finds none.
        mockJournalFindFirst.mockResolvedValue(null);
        mockDelete.mockResolvedValue({ id: 'fa-1' });

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toMatchObject({ success: true });
        const where = mockJournalFindFirst.mock.calls[0][0].where;
        expect(where.status).toBe('POSTED');
        expect(mockDelete).toHaveBeenCalledTimes(1);
    });

    it('deleteAsset is blocked for an asset created from a goods receipt', async () => {
        // Arrange
        mockFindUnique.mockResolvedValue({ goodsReceiptId: 'gr-1' });

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toMatchObject({
            success: false,
            error: expect.stringContaining('Penerimaan Barang'),
        });
        expect(mockDelete).not.toHaveBeenCalled();
    });

    it('deleteAsset stays denied for users without finance mutation access', async () => {
        // Arrange
        mockRequireMutation.mockRejectedValue(new BusinessRuleError('Unauthorized'));

        // Act
        const result = await deleteAsset('fa-1');

        // Assert
        expect(result).toMatchObject({ success: false, error: 'Unauthorized' });
        expect(mockFindUnique).not.toHaveBeenCalled();
        expect(mockDelete).not.toHaveBeenCalled();
    });
});

describe('asset-actions runDepreciation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        mockRequireMutation.mockResolvedValue({ user: { id: 'u1' } });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('runs for the WIB month, not the UTC month, near a month boundary', async () => {
        // Arrange: 1 Dec 01:00 WIB is still 30 Nov in UTC.
        vi.setSystemTime(new Date('2026-11-30T18:00:00Z'));
        mockRunWithSummary.mockResolvedValue({ journalIds: [], skippedCount: 0 });

        // Act
        await runDepreciation();

        // Assert
        expect(mockRunWithSummary).toHaveBeenCalledWith(2026, 12, 'u1');
    });

    it('reports processed and skipped counts in Indonesian', async () => {
        // Arrange
        vi.setSystemTime(new Date('2026-12-15T05:00:00Z'));
        mockRunWithSummary.mockResolvedValue({
            journalIds: ['je-1', 'je-2'],
            skippedCount: 3,
        });

        // Act
        const result = await runDepreciation();

        // Assert
        expect(result).toEqual({
            success: true,
            data: {
                count: 2,
                skipped: 3,
                message:
                    'Penyusutan diproses untuk 2 aset; 3 aset dilewati (umur manfaat habis/belum diperoleh).',
            },
        });
    });

    it('stays denied for users without finance mutation access', async () => {
        // Arrange
        mockRequireMutation.mockRejectedValue(new BusinessRuleError('Unauthorized'));

        // Act
        const result = await runDepreciation();

        // Assert
        expect(result).toMatchObject({ success: false });
        expect(mockRunWithSummary).not.toHaveBeenCalled();
    });
});
