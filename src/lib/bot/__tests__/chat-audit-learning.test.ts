import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    upsertCluster: vi.fn(),
    maybeDraft: vi.fn(),
    loggerError: vi.fn(),
    upsertFeatureSignal: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({ getMainPrisma: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/bot/metrics', () => ({ recordVirtualCsMetric: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: h.loggerError },
}));
vi.mock('../help-clustering', () => ({ upsertCluster: h.upsertCluster }));
vi.mock('../help-learning', () => ({ maybeDraftForClusterId: h.maybeDraft }));
vi.mock('../feature-signals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../feature-signals')>()),
    upsertFeatureSignal: h.upsertFeatureSignal,
}));

import { queueFeatureSignal, queueHelpLearning } from '../chat-audit';

async function flush() {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
    vi.clearAllMocks();
    h.upsertCluster.mockResolvedValue({ id: 'cluster-1' });
    h.maybeDraft.mockResolvedValue('created');
});

describe('queueHelpLearning', () => {
    it('ignores answered questions', async () => {
        queueHelpLearning('cara buat SO', 'Buka menu Sales Order lalu klik Buat.', 'SUCCESS');
        await flush();
        expect(h.upsertCluster).not.toHaveBeenCalled();
    });

    it('drafts from an unanswered question with a redacted sample', async () => {
        queueHelpLearning('cara tutup PO customer Budi', 'Belum dapat dipastikan.', 'PARTIAL');
        await flush();
        expect(h.upsertCluster).toHaveBeenCalledWith({
            question: 'cara tutup PO customer Budi',
            redactedSample: 'cara tutup PO customer [NAMA]',
        });
        expect(h.maybeDraft).toHaveBeenCalledWith('cluster-1', {});
    });

    it('learns from a SUCCESS answer that says no guide exists', async () => {
        queueHelpLearning('cara buat akun baru', 'Saya cek Knowledge Base: belum ada artikel tentang ini.', 'SUCCESS');
        await flush();
        expect(h.maybeDraft).toHaveBeenCalledWith('cluster-1', {});
    });

    it('learns from a thumbs-down even when the answer looked fine', async () => {
        queueHelpLearning('cara buat SO', 'Buka menu Sales Order.', 'SUCCESS', { disliked: true });
        await flush();
        expect(h.maybeDraft).toHaveBeenCalledWith('cluster-1', { disliked: true });
    });

    it('skips drafting when clustering returns nothing', async () => {
        h.upsertCluster.mockResolvedValue(null);
        queueHelpLearning('cara ganti jam shift', 'Belum dapat dipastikan.', 'PARTIAL');
        await flush();
        expect(h.maybeDraft).not.toHaveBeenCalled();
    });

    it('logs instead of throwing when the learning step fails', async () => {
        h.upsertCluster.mockRejectedValue(new Error('db down'));
        expect(() => queueHelpLearning('cara ganti jam shift', 'x', 'FAILED')).not.toThrow();
        await flush();
        expect(h.loggerError).toHaveBeenCalledWith('Help learning queue failed', expect.anything());
    });
});

describe('queueFeatureSignal', () => {
    beforeEach(() => {
        h.upsertFeatureSignal.mockResolvedValue(undefined);
    });

    it('records a partially answered question with user and tenant', async () => {
        await queueFeatureSignal('bisa export laporan stok ke excel per gudang', 'PARTIAL', {
            userId: 'u1',
            tenantId: 't1',
        });
        expect(h.upsertFeatureSignal).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'u1', tenantId: 't1', signalKind: 'unanswered_repeat' }),
        );
    });

    it('ignores answered questions without a feature request', async () => {
        await queueFeatureSignal('cara buat SO', 'SUCCESS', { userId: 'u1', tenantId: 't1' });
        expect(h.upsertFeatureSignal).not.toHaveBeenCalled();
    });

    it('never throws when recording fails', async () => {
        h.upsertFeatureSignal.mockRejectedValue(new Error('db down'));
        await expect(
            queueFeatureSignal('bisa export laporan stok ke excel per gudang', 'PARTIAL', {}),
        ).resolves.toBeUndefined();
        await flush();
        expect(h.loggerError).toHaveBeenCalledWith('Feature signal upsert rejected', expect.anything());
    });
});
