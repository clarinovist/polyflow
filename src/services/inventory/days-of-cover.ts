import { MovementType, type Prisma, type PrismaClient } from '@prisma/client';
import {
    DAYS_OF_COVER_ALERT_THRESHOLD,
    DAYS_OF_COVER_ITEM_LIMIT,
    DAYS_OF_COVER_WINDOW_DAYS,
} from '@/lib/constants/days-of-cover';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Hanya gudang bahan baku: kartu ini berjudul "Bahan hampir habis", jadi barang jadi
 * (yang keluar lewat pengiriman) tidak ikut dihitung.
 */
const ALERT_LOCATION_WHERE: Prisma.LocationWhereInput = {
    locationType: 'INTERNAL',
    locationPurpose: 'RAW_MATERIAL',
};

export type DaysOfCoverDb = Pick<
    PrismaClient,
    'inventory' | 'stockMovement' | 'productVariant'
>;

export interface DaysOfCoverItem {
    productVariantId: string;
    name: string;
    skuCode: string;
    unit: string;
    stockQuantity: number;
    dailyConsumption: number;
    daysOfCover: number;
}

export interface DaysOfCoverAlerts {
    items: DaysOfCoverItem[];
}

interface DaysOfCoverRow {
    productVariantId: string;
    stockQuantity: number;
    dailyConsumption: number;
    daysOfCover: number;
}

function toQuantity(value: unknown): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

/** Pure: one row per variant with outflow > 0, cover below the threshold, lowest first. */
export function computeDaysOfCoverRows(
    consumptions: ReadonlyArray<{ productVariantId: string; quantity: number }>,
    stocks: ReadonlyMap<string, number>,
): DaysOfCoverRow[] {
    return consumptions
        .filter((consumption) => consumption.quantity > 0)
        .map((consumption): DaysOfCoverRow => {
            const stockQuantity = Math.max(
                0,
                stocks.get(consumption.productVariantId) ?? 0,
            );
            const dailyConsumption =
                consumption.quantity / DAYS_OF_COVER_WINDOW_DAYS;
            return {
                productVariantId: consumption.productVariantId,
                stockQuantity,
                dailyConsumption,
                daysOfCover: stockQuantity / dailyConsumption,
            };
        })
        .filter((row) => row.daysOfCover < DAYS_OF_COVER_ALERT_THRESHOLD)
        .sort((a, b) => a.daysOfCover - b.daysOfCover)
        .slice(0, DAYS_OF_COVER_ITEM_LIMIT);
}

/**
 * Bahan hampir habis: stok di lokasi alert dibagi rata-rata keluar harian.
 * Keluar hanya dihitung untuk produksi (issue/backflush) dan pengiriman penjualan;
 * transfer, penyesuaian, dan opname tidak ikut. Estimasi, bukan jadwal pasti.
 */
export async function readDaysOfCoverAlerts(
    db: DaysOfCoverDb,
    now: Date = new Date(),
): Promise<DaysOfCoverAlerts> {
    const since = new Date(now.getTime() - DAYS_OF_COVER_WINDOW_DAYS * DAY_MS);
    const [stockGroups, consumptionGroups] = await Promise.all([
        db.inventory.groupBy({
            by: ['productVariantId'],
            where: {
                location: ALERT_LOCATION_WHERE,
                productVariant: { archivedAt: null },
            },
            _sum: { quantity: true },
        }),
        db.stockMovement.groupBy({
            by: ['productVariantId'],
            where: {
                type: MovementType.OUT,
                createdAt: { gte: since },
                fromLocation: ALERT_LOCATION_WHERE,
                productVariant: { archivedAt: null },
                OR: [
                    { productionOrderId: { not: null } },
                    { salesOrderId: { not: null } },
                ],
            },
            _sum: { quantity: true },
        }),
    ]);

    const stocks = new Map(
        stockGroups.map((group) => [
            group.productVariantId,
            toQuantity(group._sum.quantity),
        ]),
    );
    const rows = computeDaysOfCoverRows(
        consumptionGroups.map((group) => ({
            productVariantId: group.productVariantId,
            quantity: toQuantity(group._sum.quantity),
        })),
        stocks,
    );
    if (rows.length === 0) return { items: [] };

    const variants = await db.productVariant.findMany({
        where: { id: { in: rows.map((row) => row.productVariantId) } },
        select: { id: true, name: true, skuCode: true, primaryUnit: true },
    });
    const variantById = new Map(
        variants.map((variant) => [variant.id, variant]),
    );

    return {
        items: rows.flatMap((row) => {
            const variant = variantById.get(row.productVariantId);
            if (!variant) return [];
            return [
                {
                    productVariantId: row.productVariantId,
                    name: variant.name,
                    skuCode: variant.skuCode,
                    unit: variant.primaryUnit,
                    stockQuantity: row.stockQuantity,
                    dailyConsumption: row.dailyConsumption,
                    daysOfCover: row.daysOfCover,
                },
            ];
        }),
    };
}
