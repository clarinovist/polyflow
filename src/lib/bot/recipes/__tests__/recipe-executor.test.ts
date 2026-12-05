import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    onQueryDatasource: true,
    db: undefined as unknown,
    queryRaw: vi.fn(),
    executeRaw: vi.fn(),
    transactionOptions: undefined as unknown,
}));

vi.mock('@/lib/core/prisma', () => ({ tenantContext: { getStore: () => h.db } }));
vi.mock('../../durable/query-datasource', () => ({ isRunningOnQueryDatasource: () => h.onQueryDatasource }));

import { formatRecipeCell, RecipeInputError, runRecipeQuery } from '../recipe-executor';

const recipe = {
    sqlTemplate: 'SELECT "status", count(*) AS jumlah FROM "SalesOrder" WHERE "orderDate" >= :dari GROUP BY 1',
    params: [{ name: 'dari', type: 'date' as const, label: 'Dari', required: true }],
    maxRows: 2,
};

beforeEach(() => {
    vi.clearAllMocks();
    h.queryRaw.mockReset();
    h.onQueryDatasource = true;
    const tx = { $queryRaw: h.queryRaw, $executeRaw: h.executeRaw };
    h.db = {
        $transaction: async (fn: (t: typeof tx) => Promise<unknown>, options: unknown) => {
            h.transactionOptions = options;
            return fn(tx);
        },
    };
    h.queryRaw.mockResolvedValueOnce([{ set_config: '5000' }]);
});

describe('runRecipeQuery', () => {
    it('refuses to run outside the read-only query datasource', async () => {
        h.onQueryDatasource = false;
        await expect(runRecipeQuery(recipe, { dari: '2026-11-01' })).rejects.toThrow('REQUIRES_QUERY_DATASOURCE');
        expect(h.queryRaw).not.toHaveBeenCalled();
    });

    it('refuses invalid SQL even if it was stored as approved', async () => {
        await expect(
            runRecipeQuery({ ...recipe, sqlTemplate: 'DELETE FROM "SalesOrder"', params: [] }, {}),
        ).rejects.toThrow('ASSISTANT_RECIPE_SQL_INVALID');
    });

    it('reports bad parameters as a RecipeInputError', async () => {
        await expect(runRecipeQuery(recipe, { dari: 'kemarin' })).rejects.toBeInstanceOf(RecipeInputError);
    });

    it('runs read-only with a timeout, formats values and detects truncation', async () => {
        h.queryRaw.mockResolvedValueOnce([
            { status: 'OPEN', jumlah: BigInt(3) },
            { status: 'DONE', jumlah: BigInt(5) },
            { status: 'VOID', jumlah: BigInt(1) },
        ]);

        const result = await runRecipeQuery(recipe, { dari: '2026-11-01' });

        expect(h.executeRaw).toHaveBeenCalledTimes(1);
        expect(String(h.executeRaw.mock.calls[0][0].join(''))).toContain('SET TRANSACTION READ ONLY');
        expect(h.transactionOptions).toMatchObject({ isolationLevel: 'RepeatableRead', timeout: 12_000 });
        const finalQuery = h.queryRaw.mock.calls[1][0] as Prisma.Sql;
        expect(finalQuery.text).toContain('LIMIT 3');
        expect(finalQuery.values[0]).toBeInstanceOf(Date);
        expect(result).toEqual({
            columns: ['status', 'jumlah'],
            rows: [
                { status: 'OPEN', jumlah: '3' },
                { status: 'DONE', jumlah: '5' },
            ],
            truncated: true,
        });
    });
});

describe('formatRecipeCell', () => {
    it('renders database values as text', () => {
        expect(formatRecipeCell(null)).toBe('');
        expect(formatRecipeCell(new Prisma.Decimal('12.50'))).toBe('12.5');
        expect(formatRecipeCell(new Date('2026-11-01T00:00:00Z'))).toBe('2026-11-01T00:00:00.000Z');
        expect(formatRecipeCell({ a: 1 })).toBe('{"a":1}');
        expect(formatRecipeCell('x'.repeat(400))).toHaveLength(301);
    });
});
