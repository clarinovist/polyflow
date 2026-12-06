import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MovementType } from '@prisma/client';
import {
    DAYS_OF_COVER_ITEM_LIMIT,
    DAYS_OF_COVER_WINDOW_DAYS,
} from '@/lib/constants/days-of-cover';
import { readDaysOfCoverAlerts } from '../days-of-cover';

const NOW = new Date('2026-12-06T03:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const db = {
    inventory: { groupBy: vi.fn() },
    stockMovement: { groupBy: vi.fn() },
    productVariant: { findMany: vi.fn() },
};

function sumRow(productVariantId: string, quantity: number) {
    return { productVariantId, _sum: { quantity } };
}

function variantRow(id: string) {
    return { id, name: `Bahan ${id}`, skuCode: `SKU-${id}`, primaryUnit: 'KG' };
}

describe('readDaysOfCoverAlerts', () => {
    beforeEach(() => vi.resetAllMocks());

    it('returns variants whose stock covers fewer than 3 days of 30-day outflow', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([sumRow('va', 2)]);
        db.stockMovement.groupBy.mockResolvedValue([sumRow('va', 30)]);
        db.productVariant.findMany.mockResolvedValue([variantRow('va')]);

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result).toEqual({
            items: [
                {
                    productVariantId: 'va',
                    name: 'Bahan va',
                    skuCode: 'SKU-va',
                    unit: 'KG',
                    stockQuantity: 2,
                    dailyConsumption: 1,
                    daysOfCover: 2,
                },
            ],
        });
    });

    it('skips variants whose 30-day consumption is zero', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([sumRow('vz', 0)]);
        db.stockMovement.groupBy.mockResolvedValue([sumRow('vz', 0)]);

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result.items).toEqual([]);
        expect(db.productVariant.findMany).not.toHaveBeenCalled();
    });

    it('counts only OUT movements tied to production or sales orders, never transfers or adjustments', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([]);
        db.stockMovement.groupBy.mockResolvedValue([]);

        // Act
        await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        const args = db.stockMovement.groupBy.mock.calls[0][0];
        expect(args.where.type).toBe(MovementType.OUT);
        expect(args.where.OR).toEqual([
            { productionOrderId: { not: null } },
            { salesOrderId: { not: null } },
        ]);
        expect(args.where.createdAt).toEqual({
            gte: new Date(NOW.getTime() - DAYS_OF_COVER_WINDOW_DAYS * DAY_MS),
        });
    });

    it('limits stock and consumption reads to internal raw-material locations and active variants', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([]);
        db.stockMovement.groupBy.mockResolvedValue([]);

        // Act
        await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        const expectedLocation = {
            locationType: 'INTERNAL',
            locationPurpose: 'RAW_MATERIAL',
        };
        expect(db.inventory.groupBy.mock.calls[0][0].where).toEqual({
            location: expectedLocation,
            productVariant: { archivedAt: null },
        });
        expect(db.stockMovement.groupBy.mock.calls[0][0].where.fromLocation).toEqual(
            expectedLocation,
        );
        expect(db.stockMovement.groupBy.mock.calls[0][0].where.productVariant).toEqual({
            archivedAt: null,
        });
    });

    it('treats a cover of exactly 3 days as healthy and 2.99 days as an alert', async () => {
        // Arrange: daily consumption 1 for both variants
        db.inventory.groupBy.mockResolvedValue([
            sumRow('exact', 3),
            sumRow('under', 2.99),
        ]);
        db.stockMovement.groupBy.mockResolvedValue([
            sumRow('exact', 30),
            sumRow('under', 30),
        ]);
        db.productVariant.findMany.mockResolvedValue([
            variantRow('under'),
        ]);

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result.items.map((item) => item.productVariantId)).toEqual([
            'under',
        ]);
    });

    it('reports zero cover when consumption exists but no stock row does', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([]);
        db.stockMovement.groupBy.mockResolvedValue([sumRow('vn', 10)]);
        db.productVariant.findMany.mockResolvedValue([variantRow('vn')]);

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result.items).toEqual([
            expect.objectContaining({
                productVariantId: 'vn',
                stockQuantity: 0,
                daysOfCover: 0,
            }),
        ]);
    });

    it('clamps negative stock to zero cover', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([sumRow('vneg', -4)]);
        db.stockMovement.groupBy.mockResolvedValue([sumRow('vneg', 30)]);
        db.productVariant.findMany.mockResolvedValue([variantRow('vneg')]);

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result.items).toEqual([
            expect.objectContaining({ stockQuantity: 0, daysOfCover: 0 }),
        ]);
    });

    it('returns at most the item limit, lowest cover first', async () => {
        // Arrange: seven variants, covers 0.6 down to 0.0 days, inserted in reverse
        const ids = ['v6', 'v5', 'v4', 'v3', 'v2', 'v1', 'v0'];
        db.inventory.groupBy.mockResolvedValue(
            ids.map((id, index) => sumRow(id, 6 - index)),
        );
        db.stockMovement.groupBy.mockResolvedValue(
            ids.map((id) => sumRow(id, 300)),
        );
        db.productVariant.findMany.mockResolvedValue(
            ['v0', 'v1', 'v2', 'v3', 'v4'].map(variantRow),
        );

        // Act
        const result = await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(result.items.map((item) => item.productVariantId)).toEqual([
            'v0',
            'v1',
            'v2',
            'v3',
            'v4',
        ]);
        expect(result.items).toHaveLength(DAYS_OF_COVER_ITEM_LIMIT);
    });

    it('uses one groupBy per source and one findMany for the returned items only', async () => {
        // Arrange
        db.inventory.groupBy.mockResolvedValue([sumRow('a', 1), sumRow('b', 1)]);
        db.stockMovement.groupBy.mockResolvedValue([
            sumRow('a', 30),
            sumRow('b', 30),
        ]);
        db.productVariant.findMany.mockResolvedValue([
            variantRow('a'),
            variantRow('b'),
        ]);

        // Act
        await readDaysOfCoverAlerts(db as never, NOW);

        // Assert
        expect(db.inventory.groupBy).toHaveBeenCalledTimes(1);
        expect(db.stockMovement.groupBy).toHaveBeenCalledTimes(1);
        expect(db.productVariant.findMany).toHaveBeenCalledTimes(1);
        expect(db.productVariant.findMany.mock.calls[0][0].where).toEqual({
            id: { in: ['a', 'b'] },
        });
    });
});
