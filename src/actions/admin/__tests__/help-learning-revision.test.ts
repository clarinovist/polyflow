import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    auth: vi.fn(),
    draftFindUnique: vi.fn(),
    draftUpdate: vi.fn(),
    articleFindUnique: vi.fn(),
    articleUpdate: vi.fn(),
    articleCreate: vi.fn(),
    clusterUpdate: vi.fn(),
    logActivity: vi.fn(),
}));

vi.mock('@/auth', () => ({ auth: h.auth }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: h.logActivity }));
vi.mock('@/lib/core/prisma', () => ({
    getMainPrisma: () => ({
        helpLearningDraft: { findUnique: h.draftFindUnique, update: h.draftUpdate },
        helpArticle: {
            findUnique: h.articleFindUnique,
            update: h.articleUpdate,
            create: h.articleCreate,
        },
        helpQuestionCluster: { update: h.clusterUpdate },
    }),
}));

import { approveDraftAsArticle } from '../help-learning';

function draft(overrides: Record<string, unknown> = {}) {
    return {
        id: 'draft-1',
        clusterId: 'cluster-1',
        articleId: 'article-1',
        draftTitle: 'Retur Penjualan (diperbarui)',
        draftBodyMd: '## Langkah-langkah',
        summary: 'Alur retur terbaru',
        modules: ['sales'],
        tags: ['auto-learn', 'revision'],
        status: 'PENDING_REVIEW',
        cluster: null,
        ...overrides,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    h.auth.mockResolvedValue({ user: { id: 'admin-1', isSuperAdmin: true } });
    h.draftFindUnique.mockResolvedValue(draft());
    h.articleFindUnique.mockResolvedValue({ id: 'article-1', slug: 'retur-penjualan' });
    h.articleUpdate.mockResolvedValue({ id: 'article-1', version: 3 });
});

describe('approveDraftAsArticle — revision drafts', () => {
    it('updates the existing article and bumps its version', async () => {
        await approveDraftAsArticle('draft-1');

        expect(h.articleCreate).not.toHaveBeenCalled();
        expect(h.articleUpdate).toHaveBeenCalledWith({
            where: { id: 'article-1' },
            data: expect.objectContaining({
                title: 'Retur Penjualan (diperbarui)',
                bodyMd: '## Langkah-langkah',
                version: { increment: 1 },
                updatedBy: 'admin-1',
            }),
        });
        expect(h.draftUpdate).toHaveBeenCalledWith({
            where: { id: 'draft-1' },
            data: expect.objectContaining({ status: 'APPROVED', reviewedBy: 'admin-1' }),
        });
        expect(h.clusterUpdate).toHaveBeenCalledWith({
            where: { id: 'cluster-1' },
            data: { status: 'RESOLVED' },
        });
        expect(h.logActivity).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'HELP_DRAFT_APPROVED_AS_REVISION' }),
        );
    });

    it('fails clearly when the article was deleted meanwhile', async () => {
        h.articleFindUnique.mockResolvedValue(null);

        await expect(approveDraftAsArticle('draft-1')).rejects.toThrow('no longer exists');
        expect(h.draftUpdate).not.toHaveBeenCalled();
    });

    it('still survives an audit log failure', async () => {
        h.logActivity.mockRejectedValue(new Error('audit down'));
        await expect(approveDraftAsArticle('draft-1')).resolves.toMatchObject({ id: 'article-1' });
    });

    it('rejects non-super-admins', async () => {
        h.auth.mockResolvedValue({ user: { id: 'u', isSuperAdmin: false } });
        await expect(approveDraftAsArticle('draft-1')).rejects.toThrow('super-admin');
    });
});
