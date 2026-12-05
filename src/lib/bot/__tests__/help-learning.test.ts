import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { HelpQuestionCluster } from '@prisma/client';

const h = vi.hoisted(() => ({
    settingsFindUnique: vi.fn(),
    draftCount: vi.fn(),
    draftFindMany: vi.fn(),
    draftCreate: vi.fn(),
    clusterUpdate: vi.fn(),
    clusterFindUnique: vi.fn(),
    clusterFindMany: vi.fn(),
    articleFindUnique: vi.fn(),
    searchHelpArticles: vi.fn(),
    completionCreate: vi.fn(),
    loggerError: vi.fn(),
    loggerWarn: vi.fn(),
    propose: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({
        helpSettings: { findUnique: h.settingsFindUnique },
        helpLearningDraft: {
            count: h.draftCount,
            findMany: h.draftFindMany,
            create: h.draftCreate,
        },
        helpArticle: { findUnique: h.articleFindUnique },
        helpQuestionCluster: {
            update: h.clusterUpdate,
            findUnique: h.clusterFindUnique,
            findMany: h.clusterFindMany,
        },
    }),
}));

vi.mock('@/lib/config/logger', () => ({
    logger: { info: vi.fn(), warn: h.loggerWarn, error: h.loggerError },
}));

vi.mock('../help-articles', () => ({ searchHelpArticles: h.searchHelpArticles }));
vi.mock('../recipes/recipe-proposer', () => ({ proposeRecipeForCluster: h.propose }));

vi.mock('openai', () => ({
    default: class {
        chat = { completions: { create: h.completionCreate } };
    },
}));

import {
    draftForCluster,
    maybeDraftForClusterId,
    parseDecision,
    runLearningDraftJob,
} from '../help-learning';

function cluster(overrides: Partial<HelpQuestionCluster> = {}): HelpQuestionCluster {
    return {
        id: 'cluster-1',
        canonicalQuestion: 'cara menutup PO yang diterima sebagian',
        normalizedKey: 'diterima_menutup_sebagian',
        hitCount: 1,
        suggestedModule: 'purchasing',
        sampleQuestions: ['cara menutup PO yang diterima sebagian'],
        status: 'OPEN',
        lastSeenAt: new Date('2026-12-05T02:00:00Z'),
        createdAt: new Date('2026-12-05T02:00:00Z'),
        updatedAt: new Date('2026-12-05T02:00:00Z'),
        ...overrides,
    };
}

function modelReplies(content: string) {
    h.completionCreate.mockResolvedValue({ choices: [{ message: { content } }] });
}

const DRAFT_JSON = JSON.stringify({
    action: 'draft',
    title: 'Menutup PO yang diterima sebagian',
    summary: 'Cara menutup sisa PO yang tidak akan dikirim.',
    bodyMd: '## Langkah-langkah\n1. [PERLU DICEK: menu PO]',
});

beforeEach(() => {
    vi.clearAllMocks();
    h.settingsFindUnique.mockResolvedValue(null);
    h.draftCount.mockResolvedValue(0);
    h.draftFindMany.mockResolvedValue([]);
    h.draftCreate.mockResolvedValue({ id: 'draft-1' });
    h.clusterUpdate.mockResolvedValue({});
    h.searchHelpArticles.mockResolvedValue([]);
});

describe('draftForCluster', () => {
    it('creates a pending draft from a single unanswered question', async () => {
        modelReplies('Berikut JSON: ' + DRAFT_JSON);

        await expect(draftForCluster(cluster())).resolves.toBe('created');

        const data = h.draftCreate.mock.calls[0][0].data;
        expect(data).toMatchObject({
            clusterId: 'cluster-1',
            status: 'PENDING_REVIEW',
            tags: ['auto-learn'],
            modules: ['purchasing'],
        });
        expect(h.clusterUpdate).toHaveBeenCalledWith({
            where: { id: 'cluster-1' },
            data: { status: 'DRAFTED' },
        });
    });

    it('sends only redacted samples, related articles and pending titles to the model', async () => {
        h.searchHelpArticles.mockResolvedValue([
            { title: 'Cara Terima Barang', slug: 'terima-barang', summary: 'Penerimaan', modules: [], tags: [], bodyExcerpt: 'x', helpfulCount: 0 },
        ]);
        h.draftFindMany.mockImplementation(({ where }) =>
            Promise.resolve(where.status === 'PENDING_REVIEW' ? [{ draftTitle: 'Retur penjualan' }] : []),
        );
        modelReplies(DRAFT_JSON);

        await draftForCluster(cluster({ sampleQuestions: ['cara tutup PO [CONTOH]'], canonicalQuestion: 'raw question' }));

        const prompt = h.completionCreate.mock.calls[0][0].messages[1].content as string;
        expect(prompt).toContain('cara tutup PO [CONTOH]');
        expect(prompt).not.toContain('raw question');
        expect(prompt).toContain('/support/terima-barang');
        expect(prompt).toContain('Retur penjualan');
    });

    it.each([
        ['covered', 'RESOLVED'],
        ['pending', 'RESOLVED'],
        ['not_guide', 'IGNORED'],
    ])('skips when the model says %s', async (reason, status) => {
        modelReplies(JSON.stringify({ action: 'skip', reason }));

        await expect(draftForCluster(cluster())).resolves.toBe(reason);

        expect(h.draftCreate).not.toHaveBeenCalled();
        expect(h.clusterUpdate).toHaveBeenCalledWith({ where: { id: 'cluster-1' }, data: { status } });
    });

    it('ignores document-number lookups without calling the model', async () => {
        await expect(draftForCluster(cluster({ canonicalQuestion: 'BILL - 2026 -0157' }))).resolves.toBe('document_lookup');

        expect(h.completionCreate).not.toHaveBeenCalled();
        expect(h.clusterUpdate).toHaveBeenCalledWith({ where: { id: 'cluster-1' }, data: { status: 'IGNORED' } });
    });

    it('stops at the daily cap', async () => {
        h.draftCount.mockResolvedValue(20);

        await expect(draftForCluster(cluster())).resolves.toBe('daily_cap');
        expect(h.completionCreate).not.toHaveBeenCalled();
    });

    it('does not redraft while a draft is pending', async () => {
        h.draftFindMany.mockResolvedValue([{ status: 'PENDING_REVIEW', reviewedAt: null }]);

        await expect(draftForCluster(cluster())).resolves.toBe('blocked');
        expect(h.completionCreate).not.toHaveBeenCalled();
    });

    it('does not redraft a rejected topic until someone asks again', async () => {
        const lastSeenAt = new Date('2026-12-05T02:00:00Z');
        h.draftFindMany.mockResolvedValue([{ status: 'REJECTED', reviewedAt: new Date('2026-12-05T03:00:00Z') }]);
        await expect(draftForCluster(cluster({ lastSeenAt }))).resolves.toBe('blocked');

        h.draftFindMany.mockResolvedValue([{ status: 'REJECTED', reviewedAt: new Date('2026-12-05T01:00:00Z') }]);
        modelReplies(DRAFT_JSON);
        await expect(draftForCluster(cluster({ lastSeenAt }))).resolves.toBe('created');
    });

    it('holds back a draft that contains sensitive data', async () => {
        modelReplies(JSON.stringify({ action: 'draft', title: 'Hubungi kami', bodyMd: 'Kirim ke admin@example.com' }));

        await expect(draftForCluster(cluster())).resolves.toBe('sensitive');
        expect(h.draftCreate).not.toHaveBeenCalled();
        expect(h.loggerWarn).toHaveBeenCalled();
    });

    it('logs and returns no_decision when the model reply is not JSON', async () => {
        modelReplies('maaf saya tidak bisa');

        await expect(draftForCluster(cluster())).resolves.toBe('no_decision');
        expect(h.loggerWarn).toHaveBeenCalled();
    });

    it('logs and returns no_decision when the model call fails', async () => {
        h.completionCreate.mockRejectedValue(new Error('timeout'));

        await expect(draftForCluster(cluster())).resolves.toBe('no_decision');
        expect(h.loggerError).toHaveBeenCalled();
    });
});

describe('thumbs-down drafts', () => {
    const related = [
        {
            title: 'Retur Penjualan',
            slug: 'retur-penjualan',
            summary: 'Alur retur',
            modules: [],
            tags: [],
            bodyExcerpt: 'Buka /sales/returns/create lalu isi form.',
            helpfulCount: 0,
        },
    ];

    it('shows article bodies and offers a revision when the user disliked the answer', async () => {
        h.searchHelpArticles.mockResolvedValue(related);
        h.articleFindUnique.mockResolvedValue({ id: 'article-1' });
        modelReplies(
            JSON.stringify({
                action: 'revise',
                slug: 'retur-penjualan',
                title: 'Retur Penjualan (diperbarui)',
                bodyMd: '## Langkah-langkah\n1. Buka /sales/returns/create',
            }),
        );

        await expect(draftForCluster(cluster(), { disliked: true })).resolves.toBe('created');

        const prompt = h.completionCreate.mock.calls[0][0].messages[1].content as string;
        expect(prompt).toContain('TIDAK membantu');
        expect(prompt).toContain('Isi: Buka /sales/returns/create');
        expect(h.draftCreate.mock.calls[0][0].data).toMatchObject({
            articleId: 'article-1',
            tags: ['auto-learn', 'revision'],
        });
    });

    it('keeps the normal prompt without a thumbs-down', async () => {
        h.searchHelpArticles.mockResolvedValue(related);
        modelReplies(DRAFT_JSON);

        await draftForCluster(cluster());

        const prompt = h.completionCreate.mock.calls[0][0].messages[1].content as string;
        expect(prompt).not.toContain('TIDAK membantu');
        expect(prompt).not.toContain('Isi:');
        expect(h.draftCreate.mock.calls[0][0].data.articleId).toBeNull();
    });

    it('turns a revision of an article the model was not shown into a new draft', async () => {
        h.searchHelpArticles.mockResolvedValue(related);
        modelReplies(
            JSON.stringify({ action: 'revise', slug: 'other-article', title: 'X', bodyMd: 'Y' }),
        );

        await draftForCluster(cluster(), { disliked: true });

        expect(h.articleFindUnique).not.toHaveBeenCalled();
        expect(h.draftCreate.mock.calls[0][0].data).toMatchObject({
            articleId: null,
            tags: ['auto-learn'],
        });
    });

    it('reopens a topic marked covered only after a thumbs-down', async () => {
        h.clusterFindUnique.mockResolvedValue(cluster({ status: 'RESOLVED' }));
        modelReplies(DRAFT_JSON);

        await expect(maybeDraftForClusterId('cluster-1')).resolves.toBeNull();
        await expect(maybeDraftForClusterId('cluster-1', { disliked: true })).resolves.toBe('created');
    });
});

describe('maybeDraftForClusterId', () => {
    it('respects the autoLearnDraftEnabled switch', async () => {
        h.settingsFindUnique.mockResolvedValue({ valueJson: 'false' });

        await expect(maybeDraftForClusterId('cluster-1')).resolves.toBe('disabled');
        expect(h.clusterFindUnique).not.toHaveBeenCalled();
    });

    it('skips clusters that are no longer open', async () => {
        h.clusterFindUnique.mockResolvedValue(cluster({ status: 'DRAFTED' }));

        await expect(maybeDraftForClusterId('cluster-1')).resolves.toBeNull();
    });

    it('never throws when the database fails', async () => {
        h.clusterFindUnique.mockRejectedValue(new Error('db down'));

        await expect(maybeDraftForClusterId('cluster-1')).resolves.toBeNull();
        expect(h.loggerError).toHaveBeenCalled();
    });

    it('drafts an open cluster', async () => {
        h.clusterFindUnique.mockResolvedValue(cluster());
        modelReplies(DRAFT_JSON);

        await expect(maybeDraftForClusterId('cluster-1')).resolves.toBe('created');
    });
});

describe('runLearningDraftJob', () => {
    it('reports the switch being off', async () => {
        h.settingsFindUnique.mockResolvedValue({ valueJson: 'false' });

        const result = await runLearningDraftJob();
        expect(result.errors[0]).toContain('OFF');
    });

    it('drafts open clusters from a hit count of one by default', async () => {
        h.clusterFindMany.mockResolvedValue([cluster(), cluster({ id: 'cluster-2', canonicalQuestion: 'PO-2026-0001' })]);
        modelReplies(DRAFT_JSON);

        const result = await runLearningDraftJob();

        expect(h.clusterFindMany.mock.calls[0][0].where.hitCount).toEqual({ gte: 1 });
        expect(result).toEqual({ created: 1, skipped: 1, errors: [] });
    });

    it('uses the configured minimum and stops at the daily cap', async () => {
        h.settingsFindUnique.mockImplementation(({ where }) =>
            Promise.resolve(where.key === 'minClusterSizeForDraft' ? { valueJson: '2' } : null),
        );
        h.clusterFindMany.mockResolvedValue([cluster(), cluster({ id: 'cluster-2' })]);
        h.draftCount.mockResolvedValue(20);

        const result = await runLearningDraftJob();

        expect(h.clusterFindMany.mock.calls[0][0].where.hitCount).toEqual({ gte: 2 });
        expect(result.skipped).toBe(1);
    });

    it('collects per-cluster errors', async () => {
        h.clusterFindMany.mockResolvedValue([cluster()]);
        h.draftCount.mockRejectedValue(new Error('count failed'));

        const result = await runLearningDraftJob();
        expect(result.errors).toEqual(['cluster-1: count failed']);
    });

    it('treats an unreadable setting as unset', async () => {
        h.settingsFindUnique.mockResolvedValue({ valueJson: '{bad' });
        h.clusterFindMany.mockResolvedValue([]);

        const result = await runLearningDraftJob();
        expect(result).toEqual({ created: 0, skipped: 0, errors: [] });
        expect(h.loggerWarn).toHaveBeenCalled();
    });
});

describe('parseDecision', () => {
    it('rejects drafts without a title or body and unknown skip reasons', () => {
        expect(parseDecision('{"action":"draft","title":"","bodyMd":"x"}')).toBeNull();
        expect(parseDecision('{"action":"skip","reason":"bored"}')).toBeNull();
        expect(parseDecision('no json here')).toBeNull();
        expect(parseDecision('{"title": 1}')).toBeNull();
    });
});

describe('data questions', () => {
    const DATA_JSON = JSON.stringify({ action: 'skip', reason: 'data_question' });
    const dataCluster = () =>
        cluster({ canonicalQuestion: 'total penjualan bulan ini', sampleQuestions: ['total penjualan bulan ini'] });

    it('accepts data_question as a skip reason', () => {
        expect(parseDecision(DATA_JSON)).toEqual({ action: 'skip', reason: 'data_question' });
    });

    it('proposes a recipe instead of an article and marks the cluster drafted', async () => {
        modelReplies(DATA_JSON);
        h.propose.mockResolvedValue('proposed');

        await expect(draftForCluster(dataCluster())).resolves.toBe('recipe_proposed');
        expect(h.propose).toHaveBeenCalledWith(expect.objectContaining({ id: 'cluster-1' }));
        expect(h.draftCreate).not.toHaveBeenCalled();
        expect(h.clusterUpdate).toHaveBeenCalledWith({ where: { id: 'cluster-1' }, data: { status: 'DRAFTED' } });
    });

    it('ignores the cluster when no safe recipe could be proposed', async () => {
        modelReplies(DATA_JSON);
        h.propose.mockResolvedValue('skipped');

        await expect(draftForCluster(dataCluster())).resolves.toBe('data_question');
        expect(h.clusterUpdate).toHaveBeenCalledWith({ where: { id: 'cluster-1' }, data: { status: 'IGNORED' } });
    });

    it('leaves the cluster open at the recipe daily cap without stopping article sweeps', async () => {
        modelReplies(DATA_JSON);
        h.propose.mockResolvedValue('daily_cap');

        await expect(draftForCluster(dataCluster())).resolves.toBe('data_question');
        expect(h.clusterUpdate).not.toHaveBeenCalled();
    });
});
