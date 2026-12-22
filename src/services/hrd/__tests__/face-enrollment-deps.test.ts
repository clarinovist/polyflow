import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultFaceEnrollmentDeps } from '../face-enrollment-deps';
import { UnreadableFaceImageError } from '../face-enrollment-service';

const mocks = vi.hoisted(() => ({ analyze: vi.fn(), decode: vi.fn() }));

vi.mock('@/lib/core/prisma', () => ({
    getTenantIdFromContext: () => undefined,
}));
vi.mock('@/lib/face/server/engine', () => ({
    getServerFaceEngine: () => ({ analyzeImageBuffer: mocks.analyze }),
}));
vi.mock('@/lib/face/server/decode', () => ({ decodeToRgba: mocks.decode }));
vi.mock('@/lib/storage/r2', () => ({
    contentFingerprint: vi.fn(),
    buildFacePhotoKey: vi.fn(),
    uploadToR2: vi.fn(),
    deleteFacePhoto: vi.fn(),
}));

const BYTES = new Uint8Array([1, 2, 3]);

beforeEach(() => {
    vi.resetAllMocks();
    mocks.decode.mockResolvedValue({});
});

describe('defaultFaceEnrollmentDeps.analyze', () => {
    it('does not mirror an uploaded photo', async () => {
        mocks.analyze.mockResolvedValue(null);

        await defaultFaceEnrollmentDeps.analyze(BYTES);

        expect(mocks.analyze).toHaveBeenCalledWith(BYTES, { mirror: false });
        expect(mocks.decode).not.toHaveBeenCalled();
    });

    it('reports an undecodable file as unreadable', async () => {
        mocks.analyze.mockRejectedValue(new Error('bad input'));
        mocks.decode.mockRejectedValue(new Error('bad input'));

        await expect(
            defaultFaceEnrollmentDeps.analyze(BYTES),
        ).rejects.toBeInstanceOf(UnreadableFaceImageError);
    });

    it('keeps the engine error when the file itself decodes', async () => {
        mocks.analyze.mockRejectedValue(new Error('queue full'));

        await expect(defaultFaceEnrollmentDeps.analyze(BYTES)).rejects.toThrow(
            'queue full',
        );
    });
});
