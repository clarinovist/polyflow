import { describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { InventoryQueryService } from '../query-service';

vi.mock('@/lib/core/prisma', () => ({
    prisma: { stockMovement: { findMany: vi.fn() } },
}));

const USER_WITH_SECRET = {
    id: 'u-9',
    name: 'Operator Uji',
    email: 'uji@example.test',
    password: 'hash-rahasia',
};

describe('getStockMovements', () => {
    it('hanya mengirim id dan nama pembuat pergerakan stok', async () => {
        // Tiru Prisma: `true` = seluruh kolom, `select` = hanya yang diminta.
        vi.mocked(prisma.stockMovement.findMany).mockImplementation((async (args: {
            include: { createdBy: true | { select: Record<string, boolean> } };
        }) => {
            const spec = args.include.createdBy;
            const createdBy =
                spec === true
                    ? USER_WITH_SECRET
                    : Object.fromEntries(
                          Object.entries(USER_WITH_SECRET).filter(
                              ([key]) => spec.select[key],
                          ),
                      );
            return [{ createdBy }];
        }) as never);

        const rows = await InventoryQueryService.getStockMovements();

        expect(rows).toEqual([
            { createdBy: { id: 'u-9', name: 'Operator Uji' } },
        ]);
    });
});
