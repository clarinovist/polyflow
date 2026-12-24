import { describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { listCollectionActivitiesAction } from '../collection';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/auth/sales-access', () => ({
    requireSalesAccess: vi.fn(async () => ({
        user: { id: 'u-1', role: 'SALES', roles: ['SALES'] },
    })),
    requireSalesFinance: vi.fn(),
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        invoice: { findMany: vi.fn() },
        collectionActivity: { findMany: vi.fn() },
    },
}));
vi.mock('@/services/sales/collection-service', () => ({
    CollectionService: {},
}));
vi.mock('@/services/sales/remittance-service', () => ({}));

const USER_WITH_SECRET = {
    id: 'u-9',
    name: 'Sales Uji',
    email: 'uji@example.test',
    password: 'hash-rahasia',
};

describe('listCollectionActivitiesAction untuk SALES', () => {
    it('tidak mengeluarkan hash password', async () => {
        vi.mocked(prisma.invoice.findMany).mockResolvedValue([
            { id: 'inv-1' },
        ] as never);
        // Tiru Prisma: `true` = seluruh kolom, `select` = hanya yang diminta.
        vi.mocked(prisma.collectionActivity.findMany).mockImplementation((async (args: {
            include: { user: true | { select: Record<string, boolean> } };
        }) => {
            const spec = args.include.user;
            const user =
                spec === true
                    ? USER_WITH_SECRET
                    : Object.fromEntries(
                          Object.entries(USER_WITH_SECRET).filter(
                              ([key]) => spec.select[key],
                          ),
                      );
            return [{ user }];
        }) as never);

        const result = await listCollectionActivitiesAction({});

        expect(result).toEqual({
            success: true,
            data: [{ user: { id: 'u-9', name: 'Sales Uji' } }],
        });
    });
});
