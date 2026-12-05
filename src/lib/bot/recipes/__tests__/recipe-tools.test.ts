import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recipeSqlHash } from '../recipe-sql';

const h = vi.hoisted(() => ({ findMany: vi.fn(), runRecipeQuery: vi.fn() }));

vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({ assistantQueryRecipe: { findMany: h.findMany } }),
}));
vi.mock('../recipe-executor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../recipe-executor')>();
    return { ...actual, runRecipeQuery: h.runRecipeQuery };
});

import { RecipeInputError } from '../recipe-executor';
import { runApprovedQueryTool } from '../recipe-tools';

const params = [{ name: 'dari', type: 'date', label: 'Dari', required: true }];
const sql = 'SELECT count(*) AS jumlah FROM "SalesOrder" WHERE "orderDate" >= :dari';

function row(overrides: Record<string, unknown> = {}) {
    return {
        id: 'r1',
        name: 'jumlah_so',
        title: 'Jumlah SO',
        description: 'Jumlah sales order sejak tanggal tertentu.',
        sqlTemplate: sql,
        paramsSchema: params,
        requiredResource: '/sales/orders',
        sensitivity: 'normal',
        maxRows: 50,
        status: 'APPROVED',
        sqlHash: recipeSqlHash(sql, params as never),
        ...overrides,
    };
}

const context = {
    userId: 'u1',
    tenantId: 't1',
    roles: [],
    allowedResources: ['/sales'],
} as never;

beforeEach(() => {
    vi.clearAllMocks();
    h.findMany.mockResolvedValue([row()]);
});

describe('run_approved_query', () => {
    it('lists available recipes when called without a recipe', async () => {
        const evidence = await runApprovedQueryTool.execute({}, context);
        expect(evidence.summary).toContain('1 resep');
        expect(evidence.facts[0]).toMatchObject({ label: 'jumlah_so' });
        expect(evidence.facts[0].value).toContain('dari (date, wajib');
        expect(h.runRecipeQuery).not.toHaveBeenCalled();
    });

    it('hides recipes the user lacks access to', async () => {
        h.findMany.mockResolvedValue([row({ requiredResource: '/finance/journal' })]);
        const evidence = await runApprovedQueryTool.execute({ recipe: 'jumlah_so' }, context);
        expect(evidence.summary).toContain('tidak tersedia');
        expect(evidence.facts).toHaveLength(0);
        expect(h.runRecipeQuery).not.toHaveBeenCalled();
    });

    it('never runs a recipe whose SQL no longer matches the approved hash', async () => {
        h.findMany.mockResolvedValue([row({ sqlTemplate: `${sql} OR 1=1` })]);
        const evidence = await runApprovedQueryTool.execute({ recipe: 'jumlah_so' }, context);
        expect(evidence.summary).toContain('tidak tersedia');
        expect(h.runRecipeQuery).not.toHaveBeenCalled();
    });

    it('runs an approved recipe and returns rows as facts', async () => {
        h.runRecipeQuery.mockResolvedValue({ columns: ['jumlah'], rows: [{ jumlah: '7' }], truncated: false });
        const evidence = await runApprovedQueryTool.execute(
            { recipe: 'jumlah_so', params: { dari: '2026-11-01' } },
            context,
        );
        expect(h.runRecipeQuery).toHaveBeenCalledWith(expect.objectContaining({ sqlTemplate: sql }), {
            dari: '2026-11-01',
        });
        expect(evidence).toMatchObject({
            summary: 'Jumlah SO: 1 baris.',
            facts: [{ label: 'Baris 1', value: 'jumlah=7' }],
            completeness: 'complete',
            source: 'tenant-data',
        });
    });

    it('marks truncated results as partial', async () => {
        h.runRecipeQuery.mockResolvedValue({ columns: ['jumlah'], rows: [{ jumlah: '7' }], truncated: true });
        const evidence = await runApprovedQueryTool.execute({ recipe: 'jumlah_so', params: { dari: '2026-11-01' } }, context);
        expect(evidence).toMatchObject({ completeness: 'partial', confidenceCap: 0.75 });
    });

    it('explains parameter problems instead of failing', async () => {
        h.runRecipeQuery.mockRejectedValue(new RecipeInputError('Parameter dari wajib diisi.'));
        const evidence = await runApprovedQueryTool.execute({ recipe: 'jumlah_so' }, context);
        expect(evidence.summary).toContain('wajib diisi');
        expect(evidence.completeness).toBe('partial');
    });

    it('rejects calls without a user and malformed input', async () => {
        await expect(runApprovedQueryTool.execute({}, { ...(context as object), userId: '' } as never)).rejects.toThrow();
        await expect(runApprovedQueryTool.execute({ recipe: 'DROP TABLE' }, context)).rejects.toThrow();
    });

    it('labels answers from an auto-approved recipe and caps their confidence', async () => {
        h.findMany.mockResolvedValue([row({ reviewedBy: 'auto-jev' })]);
        h.runRecipeQuery.mockResolvedValue({ columns: ['jumlah'], rows: [{ jumlah: '7' }], truncated: false });

        const evidence = await runApprovedQueryTool.execute({ recipe: 'jumlah_so', params: { dari: '2026-11-01' } }, context);

        expect(evidence.summary).toContain('Angka dari resep otomatis yang belum ditinjau admin.');
        expect(evidence).toMatchObject({ confidenceCap: 0.7 });
    });
});
