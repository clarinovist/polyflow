import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recipeSqlHash } from '../recipe-sql';

const h = vi.hoisted(() => ({
    findUnique: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    listTenantsForTestRun: vi.fn(),
    testRunRecipe: vi.fn(),
    evaluateSystemOne: vi.fn(),
    isAssistantJevEnabled: vi.fn(),
    createTenantQueryDatasourceResolver: vi.fn(),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({
        assistantQueryRecipe: {
            findUnique: h.findUnique,
            findMany: h.findMany,
            updateMany: h.updateMany,
        },
    }),
}));
vi.mock('@/lib/config/logger', () => ({ logger: h.logger }));
vi.mock('../../assistant-jev', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../assistant-jev')>()),
    evaluateSystemOne: h.evaluateSystemOne,
    isAssistantJevEnabled: h.isAssistantJevEnabled,
}));
vi.mock('../../durable/query-datasource', () => ({
    createTenantQueryDatasourceResolver: h.createTenantQueryDatasourceResolver,
}));
vi.mock('../recipe-admin', () => ({
    listTenantsForTestRun: h.listTenantsForTestRun,
    testRunRecipe: h.testRunRecipe,
}));

import { autoReviewRecipe, SWEEP_LIMIT, sweepPendingRecipes } from '../recipe-auto-approve';
import { buildTestRunParams } from '../recipe-auto-review-input';

const params = [{ name: 'dari', type: 'date', label: 'Dari', required: true }];
const sql = 'SELECT count(*) AS jumlah FROM "SalesOrder" WHERE "orderDate" >= :dari';
const TENANTS = [
    { id: 't1', name: 'tenant-a' },
    { id: 't2', name: 'tenant-b' },
];
const OK_RUN = { ok: true, result: { columns: ['jumlah'], rows: [{ jumlah: '7' }], truncated: false } };

function pendingRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'r1',
        name: 'jumlah_so',
        title: 'Jumlah SO',
        description: 'Jumlah sales order sejak tanggal tertentu.',
        sqlTemplate: sql,
        paramsSchema: params,
        requiredResource: '/sales/orders',
        sensitivity: 'financial',
        maxRows: 50,
        status: 'PENDING_REVIEW',
        source: 'AUTO_LEARN',
        sourceQuestion: 'berapa sales order bulan ini',
        reviewNote: null,
        reviewedBy: null,
        version: 1,
        ...overrides,
    };
}

function jevAnswer(noul: number) {
    return {
        status: 'completed',
        data: { answers: { recipe_quality: { type: 'noul', noul } } },
        model: 'jev-test',
        usage: { inputTokens: 1, outputTokens: 1 },
    };
}

function approvalCall() {
    return h.updateMany.mock.calls.find(([arg]) => arg.data.status === 'APPROVED')?.[0];
}

function pendingNotes(): string[] {
    return h.updateMany.mock.calls
        .map(([arg]) => arg.data.reviewNote)
        .filter((note): note is string => typeof note === 'string');
}

beforeEach(() => {
    vi.clearAllMocks();
    h.isAssistantJevEnabled.mockReturnValue(true);
    h.findUnique.mockResolvedValue(pendingRow());
    h.listTenantsForTestRun.mockResolvedValue(TENANTS);
    h.testRunRecipe.mockResolvedValue(OK_RUN);
    h.evaluateSystemOne.mockResolvedValue(jevAnswer(0.9));
    h.updateMany.mockResolvedValue({ count: 1 });
    h.createTenantQueryDatasourceResolver.mockReturnValue(async () => undefined);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('autoReviewRecipe: approval', () => {
    it('approves a recipe that passes every gate, pinned to the SQL it tested', async () => {
        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toEqual({ status: 'approved', probability: 0.9 });
        expect(h.updateMany).toHaveBeenCalledWith({
            where: { id: 'r1', status: 'PENDING_REVIEW', version: 1 },
            data: expect.objectContaining({
                status: 'APPROVED',
                sqlHash: recipeSqlHash(sql, params as never),
                reviewedBy: 'auto-jev',
                requiredResource: '/sales/orders',
                sensitivity: 'financial',
            }),
        });
    });

    it('replaces the model-chosen resource and sensitivity with the derived ones', async () => {
        h.findUnique.mockResolvedValue(
            pendingRow({
                requiredResource: '/finance',
                sensitivity: 'normal',
                sqlTemplate: 'SELECT count(*) FROM "PurchaseInvoice" WHERE "invoiceDate" >= :dari',
            }),
        );

        await autoReviewRecipe('r1');

        expect(approvalCall().data).toMatchObject({
            requiredResource: '/finance/invoices/purchase',
            sensitivity: 'financial',
        });
    });

    it('sends the JEV state without any cell values', async () => {
        h.testRunRecipe.mockResolvedValue({
            ok: true,
            result: { columns: ['jumlah'], rows: [{ jumlah: 'SECRET-9911' }], truncated: false },
        });

        await autoReviewRecipe('r1');

        const [request] = h.evaluateSystemOne.mock.calls[0];
        const payload = JSON.stringify(request.state);
        expect(payload).not.toContain('SECRET-9911');
        expect(payload).not.toContain('tenant-a');
        expect(request.state.tenants).toEqual([
            { tenant: 1, rowCount: 1, columns: ['jumlah'] },
            { tenant: 2, rowCount: 1, columns: ['jumlah'] },
        ]);
        expect(request.questions.recipe_quality).toMatchObject({ type: 'noul' });
    });

    it('runs the test on every active tenant with the WIB month window and today', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        // 2026-12-04 18:00 UTC is 2026-12-05 01:00 in Jakarta.
        vi.setSystemTime(new Date('2026-12-04T18:00:00Z'));

        await autoReviewRecipe('r1');

        expect(h.testRunRecipe).toHaveBeenCalledTimes(2);
        expect(h.testRunRecipe).toHaveBeenCalledWith('r1', 't1', { dari: '2026-12-01' }, expect.any(Function));
        expect(h.testRunRecipe).toHaveBeenCalledWith('r1', 't2', { dari: '2026-12-01' }, expect.any(Function));
    });

    it('leaves a recipe edited mid-review pending for a fresh review', async () => {
        h.updateMany.mockResolvedValue({ count: 0 });

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('diubah') });
    });
});

describe('autoReviewRecipe: every failing gate stays pending with a reason', () => {
    it.each([
        ['validator', { sqlTemplate: 'SELECT pg_sleep(1) FROM "SalesOrder"', paramsSchema: [] }, /validator/],
        ['access', { sqlTemplate: 'SELECT * FROM "Employee"', paramsSchema: [] }, /berisi data terbatas/],
        [
            'untestable required param',
            {
                sqlTemplate: 'SELECT count(*) FROM "SalesOrder" WHERE "status" = :kode',
                paramsSchema: [{ name: 'kode', type: 'string', label: 'Kode', required: true }],
            },
            /tanggal/,
        ],
        ['restricted sensitivity', { sensitivity: 'restricted' }, /ditinjau manual/],
    ])('static rule: %s', async (_name, overrides, reason) => {
        h.findUnique.mockResolvedValue(pendingRow(overrides));

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending' });
        expect((outcome as { reason: string }).reason).toMatch(reason);
        expect(h.testRunRecipe).not.toHaveBeenCalled();
        expect(approvalCall()).toBeUndefined();
        expect(pendingNotes()).toEqual([expect.stringMatching(/^Auto-review: /)]);
    });

    it('keeps the recipe pending when a test run fails on a later tenant', async () => {
        h.testRunRecipe
            .mockResolvedValueOnce(OK_RUN)
            .mockResolvedValueOnce({ ok: false, error: 'column "x" does not exist' });

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('tenant 2') });
        expect(approvalCall()).toBeUndefined();
        expect(pendingNotes()[0]).toContain('tenant 2');
    });

it('does not stamp a recipe when the read-only datasource is missing, so a later sweep retries', async () => {
        h.testRunRecipe.mockResolvedValue({ ok: false, error: 'DSN read-only untuk tenant ini belum dikonfigurasi.' });

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('DSN read-only') });
        expect(pendingNotes()).toEqual([]);
        expect(approvalCall()).toBeUndefined();
    });

    it('keeps the recipe pending when no tenant is active', async () => {
        h.listTenantsForTestRun.mockResolvedValue([]);

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('tidak ada tenant') });
        // Retryable: no stamp, so the next sweep tries again.
        expect(pendingNotes()).toEqual([]);
        expect(approvalCall()).toBeUndefined();
    });

    it('keeps the recipe pending while JEV is disabled, without calling JEV', async () => {
        h.isAssistantJevEnabled.mockReturnValue(false);

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: 'JEV nonaktif' });
        expect(h.evaluateSystemOne).not.toHaveBeenCalled();
        expect(pendingNotes()).toEqual([]);
        expect(approvalCall()).toBeUndefined();
    });

    it('keeps the recipe pending when JEV is unavailable', async () => {
        h.evaluateSystemOne.mockResolvedValue({ status: 'unavailable', code: 'timeout' });

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('timeout') });
        expect(pendingNotes()).toEqual([]);
        expect(approvalCall()).toBeUndefined();
    });

    it('keeps the recipe pending below the probability threshold', async () => {
        h.evaluateSystemOne.mockResolvedValue(jevAnswer(0.79));

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: expect.stringContaining('p=0.79') });
        expect(pendingNotes()).toEqual([expect.stringContaining('p=0.79')]);
        expect(approvalCall()).toBeUndefined();
    });

    it('keeps the recipe pending when JEV answers without the expected question', async () => {
        h.evaluateSystemOne.mockResolvedValue({ status: 'completed', data: { answers: {} }, model: 'm', usage: { inputTokens: 0, outputTokens: 0 } });

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending', reason: 'JEV tidak memberi jawaban' });
    });

    it('returns pending instead of throwing when the database fails', async () => {
        h.listTenantsForTestRun.mockRejectedValue(new Error('db down'));

        const outcome = await autoReviewRecipe('r1');

        expect(outcome).toMatchObject({ status: 'pending' });
        expect(h.logger.error).toHaveBeenCalled();
        expect(approvalCall()).toBeUndefined();
    });

    it('skips rows that are not auto-learn drafts, without touching them', async () => {
        h.findUnique.mockResolvedValue(pendingRow({ source: 'ADMIN' }));

        const outcome = await autoReviewRecipe('r1');

        expect(outcome.status).toBe('skipped');
        expect(h.testRunRecipe).not.toHaveBeenCalled();
        expect(h.updateMany).not.toHaveBeenCalled();
    });

    it('skips rows that are no longer pending review', async () => {
        h.findUnique.mockResolvedValue(pendingRow({ status: 'APPROVED' }));

        expect((await autoReviewRecipe('r1')).status).toBe('skipped');
        expect(h.updateMany).not.toHaveBeenCalled();
    });
});

describe('sweepPendingRecipes', () => {
    it('selects only proposals no earlier review has settled, oldest first, up to the limit', async () => {
        h.findMany.mockResolvedValue([]);

        await sweepPendingRecipes();

        expect(SWEEP_LIMIT).toBe(10);
        expect(h.findMany).toHaveBeenCalledWith({
            where: {
                status: 'PENDING_REVIEW',
                source: 'AUTO_LEARN',
                OR: [{ reviewNote: null }, { NOT: { reviewNote: { startsWith: 'Auto-review: ' } } }],
            },
            orderBy: { createdAt: 'asc' },
            take: SWEEP_LIMIT,
            select: { id: true },
        });
    });

    it('reviews each selected row and summarises the outcomes', async () => {
        h.findMany.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
        h.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
            where.id === 'r1'
                ? pendingRow({ id: 'r1' })
                : pendingRow({ id: 'r2', sqlTemplate: 'SELECT pg_sleep(1) FROM "SalesOrder"', paramsSchema: [] }),
        );

        await expect(sweepPendingRecipes()).resolves.toEqual({
            status: 'ran',
            approved: 1,
            pending: 1,
            skipped: 0,
        });
    });

    it('does nothing while JEV is disabled', async () => {
        h.isAssistantJevEnabled.mockReturnValue(false);

        await expect(sweepPendingRecipes()).resolves.toEqual({ status: 'skipped', reason: 'JEV nonaktif' });
        expect(h.findMany).not.toHaveBeenCalled();
    });
});

describe('buildTestRunParams', () => {
    const dateParam = (name: string) => ({ name, type: 'date', label: name, required: true });

    it('uses the first day of the WIB month for dari and WIB today for other dates', () => {
        // 2026-11-30 20:00 UTC is already 2026-12-01 03:00 in Jakarta.
        const now = new Date('2026-11-30T20:00:00Z');
        expect(buildTestRunParams([dateParam('dari'), dateParam('sampai')] as never, now)).toEqual({
            dari: '2026-12-01',
            sampai: '2026-12-01',
        });
    });

    it('omits non-date params', () => {
        const now = new Date('2026-12-04T18:00:00Z');
        const mixed = [dateParam('dari'), { name: 'kode', type: 'string', label: 'Kode', required: false }];
        expect(buildTestRunParams(mixed as never, now)).toEqual({ dari: '2026-12-01' });
    });
});
