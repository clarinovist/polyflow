import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

const { mockCreate, mockDelete } = vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockDelete: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: unknown) => fn,
}));

vi.mock('@/lib/auth/finance-access', () => ({
    requireFinanceAccess: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
    requireFinanceMutation: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        fixedAsset: { create: mockCreate, delete: mockDelete },
    },
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/finance/fixed-asset-service', () => ({
    FixedAssetService: { runDepreciation: vi.fn() },
}));

import { createAsset, deleteAsset } from '../asset-actions';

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
        expect(result).toEqual({ success: true, data: undefined });
        expect(mockCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                assetCode: 'FA-0001',
                status: 'ACTIVE',
            }),
        });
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
});
