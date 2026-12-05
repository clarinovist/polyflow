import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    findUnique: vi.fn(),
    interactionUpdate: vi.fn(),
    articleUpdateMany: vi.fn(),
    queueHelpLearning: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => {
    const tx = {
        helpInteraction: { update: h.interactionUpdate },
        helpArticle: { updateMany: h.articleUpdateMany },
    };
    return {
        getMainPrisma: () => ({
            helpInteraction: { findUnique: h.findUnique },
            $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
        }),
    };
});
vi.mock('../chat-audit', () => ({ queueHelpLearning: h.queueHelpLearning }));

import { applyInteractionFeedback } from '../interaction-feedback';

function interaction(overrides: Record<string, unknown> = {}) {
    return {
        id: 'int-1',
        userId: 'user-1',
        tenantId: 'tenant-1',
        question: 'cara retur penjualan',
        answerPreview: 'Buka menu retur.',
        citedSlugs: ['retur-penjualan'],
        feedback: null,
        ...overrides,
    };
}

const rate = (
    feedback: 'UP' | 'DOWN',
    userId = 'user-1',
    tenantId = 'tenant-1',
) => applyInteractionFeedback({ interactionId: 'int-1', userId, tenantId, feedback });

beforeEach(() => {
    vi.clearAllMocks();
    h.findUnique.mockResolvedValue(interaction());
});

describe('applyInteractionFeedback', () => {
    it('returns not_found for an unknown interaction', async () => {
        h.findUnique.mockResolvedValue(null);
        await expect(rate('UP')).resolves.toBe('not_found');
    });

    it('rejects anonymous interactions and other users', async () => {
        h.findUnique.mockResolvedValue(interaction({ userId: null }));
        await expect(rate('UP')).resolves.toBe('forbidden');

        h.findUnique.mockResolvedValue(interaction());
        await expect(rate('UP', 'user-2')).resolves.toBe('forbidden');
        expect(h.interactionUpdate).not.toHaveBeenCalled();
    });

    it('rejects the same user rating an answer from another tenant', async () => {
        await expect(rate('UP', 'user-1', 'tenant-2')).resolves.toBe('forbidden');
        h.findUnique.mockResolvedValue(interaction({ tenantId: null }));
        await expect(rate('UP')).resolves.toBe('forbidden');
        expect(h.interactionUpdate).not.toHaveBeenCalled();
    });

    it('counts a first thumbs-up on the cited articles without learning', async () => {
        await expect(rate('UP')).resolves.toBe('ok');

        expect(h.interactionUpdate).toHaveBeenCalledWith({ where: { id: 'int-1' }, data: { feedback: 'UP' } });
        expect(h.articleUpdateMany).toHaveBeenCalledTimes(1);
        expect(h.articleUpdateMany).toHaveBeenCalledWith({
            where: { slug: { in: ['retur-penjualan'] } },
            data: { helpfulCount: { increment: 1 } },
        });
        expect(h.queueHelpLearning).not.toHaveBeenCalled();
    });

    it('moves the count when the rating changes and queues a disliked draft', async () => {
        h.findUnique.mockResolvedValue(interaction({ feedback: 'UP' }));

        await expect(rate('DOWN')).resolves.toBe('ok');

        expect(h.articleUpdateMany).toHaveBeenNthCalledWith(1, {
            where: { slug: { in: ['retur-penjualan'] }, helpfulCount: { gt: 0 } },
            data: { helpfulCount: { decrement: 1 } },
        });
        expect(h.articleUpdateMany).toHaveBeenNthCalledWith(2, {
            where: { slug: { in: ['retur-penjualan'] } },
            data: { notHelpfulCount: { increment: 1 } },
        });
        expect(h.queueHelpLearning).toHaveBeenCalledWith('cara retur penjualan', 'Buka menu retur.', 'PARTIAL', {
            disliked: true,
        });
    });

    it('does nothing when the same rating is sent twice', async () => {
        h.findUnique.mockResolvedValue(interaction({ feedback: 'DOWN' }));

        await expect(rate('DOWN')).resolves.toBe('ok');
        expect(h.interactionUpdate).not.toHaveBeenCalled();
        expect(h.queueHelpLearning).not.toHaveBeenCalled();
    });

    it('skips article counters when nothing was cited', async () => {
        h.findUnique.mockResolvedValue(interaction({ citedSlugs: [] }));

        await rate('DOWN');
        expect(h.articleUpdateMany).not.toHaveBeenCalled();
        expect(h.queueHelpLearning).toHaveBeenCalled();
    });
});
