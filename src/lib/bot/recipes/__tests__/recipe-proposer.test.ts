import type { HelpQuestionCluster } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    count: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    completionCreate: vi.fn(),
    autoReviewRecipe: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({
        assistantQueryRecipe: {
            count: h.count,
            findFirst: h.findFirst,
            findMany: h.findMany,
            findUnique: h.findUnique,
            create: h.create,
        },
    }),
}));
vi.mock('@/lib/config/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('openai', () => ({
    default: class {
        chat = { completions: { create: h.completionCreate } };
    },
}));

vi.mock('../recipe-auto-approve', () => ({ autoReviewRecipe: h.autoReviewRecipe }));

import { proposeRecipeForCluster } from '../recipe-proposer';

const cluster = {
    id: 'clusterabc12',
    canonicalQuestion: 'total penjualan bulan ini',
    sampleQuestions: ['total penjualan bulan ini per pelanggan'],
} as unknown as HelpQuestionCluster;

const RECIPE = {
    action: 'recipe',
    name: 'penjualan_per_pelanggan',
    title: 'Penjualan per pelanggan',
    description: 'Total nilai sales order per pelanggan dalam rentang tanggal.',
    sqlTemplate:
        'SELECT c."name", count(*) AS jumlah FROM "SalesOrder" s JOIN "Customer" c ON c."id" = s."customerId" WHERE s."orderDate" >= :dari AND s."orderDate" < :sampai GROUP BY 1',
    params: [
        { name: 'dari', type: 'date', label: 'Dari', required: true },
        { name: 'sampai', type: 'date', label: 'Sampai', required: true },
    ],
    requiredResource: '/sales/orders',
    sensitivity: 'normal',
};

function modelReplies(value: unknown) {
    h.completionCreate.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(value) } }] });
}

beforeEach(() => {
    vi.clearAllMocks();
    h.count.mockResolvedValue(0);
    h.findFirst.mockResolvedValue(null);
    h.findMany.mockResolvedValue([]);
    h.findUnique.mockResolvedValue(null);
    h.create.mockResolvedValue({ id: 'r1' });
    h.autoReviewRecipe.mockResolvedValue({ status: 'pending', reason: 'x' });
});

describe('proposeRecipeForCluster', () => {
    it('saves a valid proposal as PENDING_REVIEW, never approved', async () => {
        modelReplies(RECIPE);

        await expect(proposeRecipeForCluster(cluster)).resolves.toBe('proposed');
        expect(h.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                name: 'penjualan_per_pelanggan',
                status: 'PENDING_REVIEW',
                source: 'AUTO_LEARN',
                clusterId: 'clusterabc12',
                sourceQuestion: 'total penjualan bulan ini per pelanggan',
                reviewNote: null,
            }),
        });
        expect(h.create.mock.calls[0][0].data).not.toHaveProperty('sqlHash');
    });

    it('hands the saved proposal to the auto-review gate', async () => {
        modelReplies(RECIPE);
        await expect(proposeRecipeForCluster(cluster)).resolves.toBe('proposed');
        expect(h.autoReviewRecipe).toHaveBeenCalledWith('r1');
    });

    it('still reports the proposal when auto-review throws', async () => {
        modelReplies(RECIPE);
        h.autoReviewRecipe.mockRejectedValue(new Error('jev down'));
        await expect(proposeRecipeForCluster(cluster)).resolves.toBe('proposed');
    });

    it('derives the resource when the model leaves requiredResource out', async () => {
        const { requiredResource: _omitted, ...withoutResource } = RECIPE;
        modelReplies(withoutResource);
        await proposeRecipeForCluster(cluster);
        expect(h.create.mock.calls[0][0].data.requiredResource).toBe('/sales/orders');
    });

    it('tells the model the WIB date and opening-balance rules', async () => {
        modelReplies({ action: 'skip' });
        await proposeRecipeForCluster(cluster);
        const prompt = h.completionCreate.mock.calls[0][0].messages[1].content as string;
        expect(prompt).toContain("'Asia/Jakarta'");
        expect(prompt).toContain('SO-OPEN-');
    });

    it('sends schema structure for relevant tables to the model', async () => {
        modelReplies({ action: 'skip' });
        await proposeRecipeForCluster(cluster);
        const prompt = h.completionCreate.mock.calls[0][0].messages[1].content as string;
        expect(prompt).toContain('"SalesOrder": "id" String');
        expect(prompt).toContain('"Customer"');
        expect(prompt).not.toMatch(/"User"[,:]/);
    });

    it('keeps validator issues for the reviewer instead of dropping the proposal', async () => {
        modelReplies({ ...RECIPE, sqlTemplate: 'SELECT * FROM "SalesOrder" WHERE "orderDate" >= :dari', params: [] });
        await proposeRecipeForCluster(cluster);
        expect(h.create.mock.calls[0][0].data.reviewNote).toContain('belum dideklarasikan');
    });

    it('forces personal sensitivity for HRD tables', async () => {
        modelReplies({ ...RECIPE, sqlTemplate: 'SELECT count(*) FROM "Payslip" WHERE "createdAt" >= :dari AND "createdAt" < :sampai' });
        await proposeRecipeForCluster(cluster);
        expect(h.create.mock.calls[0][0].data.sensitivity).toBe('personal');
    });

    it('suffixes a name that is already taken', async () => {
        modelReplies(RECIPE);
        h.findUnique.mockResolvedValue({ id: 'other' });
        await proposeRecipeForCluster(cluster);
        expect(h.create.mock.calls[0][0].data.name).toBe('penjualan_per_pelanggan_abc12');
    });

    it.each([
        ['daily_cap', () => h.count.mockResolvedValue(10)],
        ['exists', () => h.findFirst.mockResolvedValue({ id: 'r0' })],
        ['skipped', () => modelReplies({ action: 'skip' })],
        ['invalid', () => modelReplies({ ...RECIPE, requiredResource: 'sales' })],
        ['sensitive', () => modelReplies({ ...RECIPE, description: 'Hubungi budi@contoh.com untuk total penjualan.' })],
        ['no_decision', () => h.completionCreate.mockRejectedValue(new Error('timeout'))],
    ])('returns %s without saving', async (outcome, arrange) => {
        modelReplies(RECIPE);
        arrange();
        await expect(proposeRecipeForCluster(cluster)).resolves.toBe(outcome);
        expect(h.create).not.toHaveBeenCalled();
    });
});
