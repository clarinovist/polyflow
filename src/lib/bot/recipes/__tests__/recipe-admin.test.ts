import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recipeSqlHash } from '../recipe-sql';

const h = vi.hoisted(() => ({
    findUnique: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    logActivity: vi.fn(),
    runRecipeQuery: vi.fn(),
    runWithQueryDatasource: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({
        assistantQueryRecipe: { findUnique: h.findUnique, update: h.update, create: h.create },
    }),
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: h.logActivity }));
vi.mock('../../durable/query-datasource', () => ({
    createTenantQueryDatasourceResolver: () => async () => undefined,
    runWithQueryDatasource: h.runWithQueryDatasource,
}));
vi.mock('../recipe-executor', () => ({ runRecipeQuery: h.runRecipeQuery }));

import { approveRecipe, rejectRecipe, saveRecipe, testRunRecipe } from '../recipe-admin';

const params = [{ name: 'dari', type: 'date', label: 'Dari', required: true }];
const sql = 'SELECT count(*) FROM "SalesOrder" WHERE "orderDate" >= :dari';

function input(overrides: Record<string, unknown> = {}) {
    return {
        name: 'jumlah_so',
        title: 'Jumlah SO',
        description: 'Jumlah sales order sejak tanggal tertentu.',
        sqlTemplate: sql,
        params,
        requiredResource: '/sales/orders',
        sensitivity: 'normal',
        maxRows: 50,
        ...overrides,
    };
}

function stored(overrides: Record<string, unknown> = {}) {
    return { id: 'r1', ...input(), paramsSchema: params, status: 'PENDING_REVIEW', version: 1, reviewNote: null, ...overrides };
}

beforeEach(() => {
    vi.clearAllMocks();
    h.create.mockImplementation(async ({ data }) => ({ id: 'r1', ...data }));
    h.update.mockImplementation(async ({ data }) => ({ id: 'r1', name: 'jumlah_so', ...data }));
    h.findUnique.mockResolvedValue(stored());
    h.runWithQueryDatasource.mockImplementation((_url: string, op: () => Promise<unknown>) => op());
});

describe('saveRecipe', () => {
    it('creates a recipe pending review without a hash', async () => {
        const { validation } = await saveRecipe(input(), 'admin-1');
        expect(validation.ok).toBe(true);
        expect(h.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ status: 'PENDING_REVIEW', sqlHash: null, createdBy: 'admin-1' }),
        });
        expect(h.logActivity).toHaveBeenCalledWith(expect.objectContaining({ action: 'ASSISTANT_RECIPE_CREATED' }));
    });

    it('drops an existing approval on edit', async () => {
        await saveRecipe(input({ title: 'Jumlah SO baru' }), 'admin-1', 'r1');
        expect(h.update).toHaveBeenCalledWith({
            where: { id: 'r1' },
            data: expect.objectContaining({ status: 'PENDING_REVIEW', sqlHash: null, version: { increment: 1 } }),
        });
    });

    it('saves unsafe SQL but reports why it cannot be approved', async () => {
        const { validation } = await saveRecipe(input({ sqlTemplate: 'SELECT pg_sleep(10) FROM "SalesOrder"', params: [] }), 'admin-1');
        expect(validation.ok).toBe(false);
    });

    it('stores several resource paths as one comma-separated list', async () => {
        await saveRecipe(input({ requiredResource: '/sales/orders, /finance/aging' }), 'admin-1');
        expect(h.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ requiredResource: '/sales/orders,/finance/aging' }),
        });
    });

    it('rejects more than six resource paths', async () => {
        const seven = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'].join(',');
        await expect(saveRecipe(input({ requiredResource: seven }), 'admin-1')).rejects.toThrow('Resource');
    });

    it('clears the old review note when an edit goes back to review', async () => {
        await saveRecipe(input({ title: 'Jumlah SO baru' }), 'admin-1', 'r1');
        expect(h.update).toHaveBeenCalledWith({
            where: { id: 'r1' },
            data: expect.objectContaining({ reviewNote: null }),
        });
    });

    it('rejects malformed input', async () => {
        await expect(saveRecipe(input({ name: 'Bad Name' }), 'admin-1')).rejects.toThrow('Nama');
        await expect(saveRecipe(input({ requiredResource: 'sales' }), 'admin-1')).rejects.toThrow('Resource');
    });
});

describe('approveRecipe', () => {
    it('pins the approved SQL with a hash', async () => {
        await approveRecipe('r1', 'admin-1', 'ok');
        expect(h.update).toHaveBeenCalledWith({
            where: { id: 'r1' },
            data: expect.objectContaining({
                status: 'APPROVED',
                sqlHash: recipeSqlHash(sql, params as never),
                reviewedBy: 'admin-1',
                reviewNote: 'ok',
            }),
        });
        expect(h.logActivity).toHaveBeenCalledWith(expect.objectContaining({ action: 'ASSISTANT_RECIPE_APPROVED' }));
    });

    it('refuses SQL that fails validation', async () => {
        h.findUnique.mockResolvedValue(stored({ sqlTemplate: 'SELECT * FROM "User"', paramsSchema: [] }));
        await expect(approveRecipe('r1', 'admin-1')).rejects.toThrow('User');
        expect(h.update).not.toHaveBeenCalled();
    });

    it('requires personal sensitivity for HRD/payroll tables', async () => {
        h.findUnique.mockResolvedValue(stored({ sqlTemplate: 'SELECT count(*) FROM "Payslip"', paramsSchema: [] }));
        await expect(approveRecipe('r1', 'admin-1')).rejects.toThrow('personal');

        h.findUnique.mockResolvedValue(
            stored({ sqlTemplate: 'SELECT count(*) FROM "Payslip"', paramsSchema: [], sensitivity: 'personal' }),
        );
        await expect(approveRecipe('r1', 'admin-1')).resolves.toMatchObject({ status: 'APPROVED' });
    });

    it('refuses retired recipes', async () => {
        h.findUnique.mockResolvedValue(stored({ status: 'RETIRED' }));
        await expect(approveRecipe('r1', 'admin-1')).rejects.toThrow('dipensiunkan');
    });
});

describe('rejectRecipe', () => {
    it('clears the hash so the recipe cannot run', async () => {
        await rejectRecipe('r1', 'admin-1', 'salah tabel');
        expect(h.update).toHaveBeenCalledWith({
            where: { id: 'r1' },
            data: expect.objectContaining({ status: 'REJECTED', sqlHash: null, reviewNote: 'salah tabel' }),
        });
    });
});

describe('testRunRecipe', () => {
    it('fails closed when the tenant has no read-only datasource', async () => {
        await expect(testRunRecipe('r1', 't1', {}, async () => undefined)).resolves.toEqual({
            ok: false,
            error: 'DSN read-only untuk tenant ini belum dikonfigurasi.',
        });
        expect(h.runRecipeQuery).not.toHaveBeenCalled();
    });

    it('runs on the read-only datasource with at most 20 rows', async () => {
        h.runRecipeQuery.mockResolvedValue({ columns: ['count'], rows: [{ count: '1' }], truncated: false });
        const outcome = await testRunRecipe('r1', 't1', { dari: '2026-11-01' }, async () => 'postgres://ro@db/t1');
        expect(outcome.ok).toBe(true);
        expect(h.runWithQueryDatasource).toHaveBeenCalledWith('postgres://ro@db/t1', expect.any(Function));
        expect(h.runRecipeQuery).toHaveBeenCalledWith(expect.objectContaining({ maxRows: 20 }), { dari: '2026-11-01' });
    });

    it('returns database errors as a short message', async () => {
        h.runRecipeQuery.mockRejectedValue(new Error('column "x" does not exist'));
        await expect(testRunRecipe('r1', 't1', { dari: '2026-11-01' }, async () => 'postgres://ro@db/t1')).resolves.toEqual({
            ok: false,
            error: 'column "x" does not exist',
        });
    });
});
