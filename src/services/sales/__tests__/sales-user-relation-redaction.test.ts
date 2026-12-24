import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { CollectionService } from '../collection-service';
import { listTeamVisits } from '../visit-supervision-service';

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        collectionActivity: { findMany: vi.fn() },
        salesVisit: { findMany: vi.fn(), count: vi.fn() },
    },
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const USER_WITH_SECRET = {
    id: 'u-9',
    name: 'Sales Uji',
    email: 'uji@example.test',
    password: 'hash-rahasia',
};

/** Tiru Prisma: relasi `true` mengembalikan seluruh kolom, `select` hanya yang diminta. */
async function findWithUser(args: unknown) {
    const spec = (args as { include: { user: unknown } }).include.user;
    if (spec === true) return [{ user: USER_WITH_SECRET }];
    const { select } = spec as { select: Record<string, boolean> };
    const user = Object.fromEntries(
        Object.entries(USER_WITH_SECRET).filter(([key]) => select[key]),
    );
    return [{ user }];
}

const SAFE_USER = { user: { id: 'u-9', name: 'Sales Uji' } };

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.collectionActivity.findMany).mockImplementation(
        findWithUser as never,
    );
    vi.mocked(prisma.salesVisit.findMany).mockImplementation(
        findWithUser as never,
    );
    vi.mocked(prisma.salesVisit.count).mockResolvedValue(1);
});

describe('relasi user di layanan penjualan', () => {
    it('listCollectionActivities tidak mengeluarkan hash password', async () => {
        const rows = await CollectionService.listCollectionActivities({});

        expect(rows).toEqual([SAFE_USER]);
    });

    it('getOverduePromises tidak mengeluarkan hash password', async () => {
        const rows = await CollectionService.getOverduePromises(new Date());

        expect(rows).toEqual([SAFE_USER]);
    });

    it('listTeamVisits tidak mengeluarkan hash password', async () => {
        const result = await listTeamVisits({
            from: new Date('2026-01-01'),
            to: new Date('2026-01-31'),
        });

        expect(result.visits).toEqual([SAFE_USER]);
    });
});
