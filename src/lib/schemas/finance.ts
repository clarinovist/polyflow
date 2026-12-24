import { z } from 'zod';
import { AssetStatus } from '@prisma/client';
import { MAX_ASSET_QUANTITY } from '@/lib/finance/fixed-asset-form';

const ASSET_QUANTITY_MESSAGE = `Jumlah unit harus bilangan bulat 1 sampai ${MAX_ASSET_QUANTITY}`;

export const assetSchema = z.object({
    name: z.string().min(3, 'Nama aset minimal 3 karakter'),
    assetCode: z.string().min(3, 'Kode aset minimal 3 karakter'),
    category: z.string().min(1, 'Kategori wajib diisi'), // Can be enum later if needed
    purchaseDate: z.date(),
    purchaseValue: z.coerce
        .number()
        .min(0, 'Nilai perolehan tidak boleh negatif'),
    scrapValue: z.coerce
        .number()
        .min(0, 'Nilai sisa tidak boleh negatif')
        .default(0),
    usefulLifeMonths: z.coerce
        .number()
        .int()
        .min(1, 'Umur manfaat minimal 1 bulan'),
    depreciationMethod: z.string().default('STRAIGHT_LINE'),
    status: z.nativeEnum(AssetStatus).default(AssetStatus.ACTIVE),

    // Accounts linkage
    assetAccountId: z.string().min(1, 'Akun aset wajib dipilih'),
    depreciationAccountId: z
        .string()
        .min(1, 'Akun biaya penyusutan wajib dipilih'),
    accumulatedDepreciationAccountId: z
        .string()
        .min(1, 'Akun akumulasi penyusutan wajib dipilih'),

    locationId: z.string().optional(),
});

export type AssetFormValues = z.infer<typeof assetSchema>;

// Create only: how many identical asset cards to open (one per physical unit).
export const createAssetSchema = assetSchema.extend({
    quantity: z.coerce
        .number()
        .int(ASSET_QUANTITY_MESSAGE)
        .min(1, ASSET_QUANTITY_MESSAGE)
        .max(MAX_ASSET_QUANTITY, ASSET_QUANTITY_MESSAGE)
        .default(1),
});

export type CreateAssetValues = AssetFormValues & { quantity?: number };

/** Bulan awal susulan penyusutan. */
export const depreciationCatchUpSchema = z.object({
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
});

export type DepreciationCatchUpValues = z.infer<
    typeof depreciationCatchUpSchema
>;

export const budgetSchema = z.object({
    accountId: z.string().min(1, 'Account is required'),
    year: z.coerce.number().int().min(2000).max(2100),
    month: z.coerce.number().int().min(1).max(12),
    amount: z.coerce.number().min(0, 'Amount must be positive'),
});

export type BudgetFormValues = z.infer<typeof budgetSchema>;
