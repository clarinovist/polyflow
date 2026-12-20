import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    getKioskFaceSuggestEnabled,
    suggestKioskFaces,
} from '../kiosk-face';
import { rateLimit } from '@/lib/api/rate-limit';
import { logger } from '@/lib/config/logger';
import {
    FACE_EMBEDDING_DIM,
    FACE_SUGGEST_RATE_LIMIT,
    FACE_SUGGEST_RATE_WINDOW_MS,
} from '@/lib/face/constants';

const mocks = vi.hoisted(() => ({
    settingFindMany: vi.fn(),
    suggest: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({
    prisma: { appSetting: { findMany: mocks.settingFindMany } },
    getTenantIdFromContext: () => 'tenant-1',
}));
vi.mock('@/lib/api/rate-limit', () => ({ rateLimit: vi.fn() }));
vi.mock('@/lib/hrd/kiosk-guard', () => ({
    getClientIp: vi.fn(async () => '10.0.0.7'),
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/services/hrd/kiosk-face-service', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/hrd/kiosk-face-service')
    >()),
    suggestEmployeesByFace: mocks.suggest,
}));

const unit = () =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === 0 ? 1 : 0));
const SUGGESTION = { employeeId: 'e1', name: 'Budi', code: 'K1', score: 0.7 };

const armFlag = (on: boolean) =>
    mocks.settingFindMany.mockResolvedValue(
        on ? [{ key: 'attendance.faceSuggestEnabled', value: 'true' }] : [],
    );

describe('getKioskFaceSuggestEnabled', () => {
    beforeEach(() => vi.clearAllMocks());

    it('is off by default', async () => {
        armFlag(false);
        expect(await getKioskFaceSuggestEnabled()).toEqual({
            success: true,
            data: false,
        });
    });

    it('is on when the tenant enabled it', async () => {
        armFlag(true);
        expect(await getKioskFaceSuggestEnabled()).toEqual({
            success: true,
            data: true,
        });
    });

    it('degrades to off when settings cannot be read', async () => {
        mocks.settingFindMany.mockRejectedValue(new Error('db down'));
        expect(await getKioskFaceSuggestEnabled()).toEqual({
            success: true,
            data: false,
        });
    });
});

describe('suggestKioskFaces', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(rateLimit).mockReturnValue({
            success: true,
            count: 1,
            remaining: 1,
        });
        armFlag(true);
        mocks.suggest.mockResolvedValue([SUGGESTION]);
    });

    it('returns candidates for a valid embedding', async () => {
        const res = await suggestKioskFaces(unit());
        expect(res).toEqual({ success: true, data: [SUGGESTION] });
        expect(mocks.suggest).toHaveBeenCalledWith(
            expect.anything(),
            'tenant-1',
            unit(),
        );
    });

    it('returns nothing and never touches the gallery when the flag is off', async () => {
        armFlag(false);
        const res = await suggestKioskFaces(unit());
        expect(res).toEqual({ success: true, data: [] });
        expect(mocks.suggest).not.toHaveBeenCalled();
    });

    it.each([
        ['wrong length', [1, 0]],
        ['NaN entry', [Number.NaN, ...unit().slice(1)]],
        ['unnormalised', unit().map((v) => v * 5)],
    ])('rejects an invalid embedding (%s)', async (_label, embedding) => {
        const res = await suggestKioskFaces(embedding as number[]);
        expect(res.success).toBe(false);
        expect(mocks.suggest).not.toHaveBeenCalled();
    });

    it('rate limits per IP with its own bucket', async () => {
        vi.mocked(rateLimit).mockReturnValue({
            success: false,
            count: 999,
            remaining: 0,
        });
        const res = await suggestKioskFaces(unit());
        expect(rateLimit).toHaveBeenCalledWith(
            'kiosk-face:10.0.0.7',
            FACE_SUGGEST_RATE_LIMIT,
            FACE_SUGGEST_RATE_WINDOW_MS,
        );
        expect(res).toEqual({
            success: false,
            error: 'Terlalu banyak permintaan',
        });
        expect(mocks.suggest).not.toHaveBeenCalled();
    });

    it('fails open with an empty list and logs when matching throws', async () => {
        mocks.suggest.mockRejectedValue(new Error('boom'));
        const res = await suggestKioskFaces(unit());
        expect(res).toEqual({ success: true, data: [] });
        expect(logger.error).toHaveBeenCalled();
    });

    it('never includes embeddings in the response', async () => {
        const res = await suggestKioskFaces(unit());
        expect(JSON.stringify(res)).not.toContain('embedding');
    });
});
