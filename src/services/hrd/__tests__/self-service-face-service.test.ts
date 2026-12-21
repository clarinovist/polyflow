import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
    FACE_EMBEDDING_DIM,
    FACE_MATCH_THRESHOLD,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import {
    invalidateCachedGallery,
    readCachedGallery,
    writeCachedGallery,
} from '@/lib/face/gallery-cache';
import {
    decideFaceCheck,
    isFaceVerifySelfServiceEnabled,
    parseSelfServiceFace,
    recordSelfServiceFaceCheck,
    runSelfServiceFaceCheck,
} from '../self-service-face-service';
import { logger } from '@/lib/config/logger';

vi.mock('@/lib/core/prisma', () => ({ getTenantIdFromContext: () => 't1' }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const db = {
    employeeFaceEmbedding: {
        findMany: vi.fn(),
        createMany: vi.fn(),
        deleteMany: vi.fn(),
    },
    attendanceRecord: { update: vi.fn() },
};
const prisma = db as unknown as PrismaClient;

const unit = (index = 0) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));

/** Vektor satuan dengan cosine tepat `cosine` terhadap unit(0). */
function withCosine(cosine: number): number[] {
    const v = new Array<number>(FACE_EMBEDDING_DIM).fill(0);
    v[0] = cosine;
    v[1] = Math.sqrt(1 - cosine * cosine);
    return v;
}

const reading = (embedding: number[]) => ({ embedding, quality: 0.95 });
const RECORD = { id: 'rec-1', employeeId: 'emp-1' };
const PHOTO = '/api/images/t/attendance/emp-1/in.jpg';

beforeEach(() => {
    vi.clearAllMocks();
    db.employeeFaceEmbedding.findMany.mockResolvedValue([]);
    db.employeeFaceEmbedding.createMany.mockResolvedValue({ count: 1 });
    db.attendanceRecord.update.mockResolvedValue({});
});

describe('isFaceVerifySelfServiceEnabled', () => {
    it('is on only for the literal string true', () => {
        const key = 'attendance.faceVerifySelfServiceEnabled';
        expect(isFaceVerifySelfServiceEnabled({ [key]: 'true' })).toBe(true);
        expect(isFaceVerifySelfServiceEnabled({ [key]: 'false' })).toBe(false);
        expect(isFaceVerifySelfServiceEnabled({ [key]: null })).toBe(false);
        expect(isFaceVerifySelfServiceEnabled({})).toBe(false);
    });
});

describe('parseSelfServiceFace', () => {
    it('accepts a valid reading', () => {
        expect(parseSelfServiceFace(reading(unit()))).toEqual({
            kind: 'reading',
            embedding: unit(),
            quality: 0.95,
        });
    });

    it('maps {noFace:true} to noFace', () => {
        expect(parseSelfServiceFace({ noFace: true })).toEqual({ kind: 'noFace' });
    });

    it.each([
        ['undefined', undefined],
        ['null', null],
        ['a string', 'x'],
        ['noFace false', { noFace: false }],
        ['short embedding', { embedding: [1, 2, 3], quality: 1 }],
        ['bad quality', { embedding: unit(), quality: 7 }],
        ['unnormalised', { embedding: unit().map((v) => v * 5), quality: 1 }],
    ])('treats %s as missing', (_label, input) => {
        expect(parseSelfServiceFace(input)).toEqual({ kind: 'missing' });
    });
});

describe('decideFaceCheck', () => {
    const face = (embedding: number[]) =>
        parseSelfServiceFace(reading(embedding));

    it('is NOT_CHECKED when the client sent nothing usable', () => {
        expect(decideFaceCheck({ kind: 'missing' }, [unit()])).toEqual({
            status: 'NOT_CHECKED',
            score: null,
        });
    });

    it('is NO_FACE when the client saw no single face', () => {
        expect(decideFaceCheck({ kind: 'noFace' }, [unit()])).toEqual({
            status: 'NO_FACE',
            score: null,
        });
    });

    it('is NO_REFERENCE (null score) when the employee has no reference yet', () => {
        expect(decideFaceCheck(face(unit()), [])).toEqual({
            status: 'NO_REFERENCE',
            score: null,
        });
    });

    it('is MATCH with the best cosine across all references', () => {
        const outcome = decideFaceCheck(face(unit(0)), [unit(1), withCosine(0.8)]);
        expect(outcome.status).toBe('MATCH');
        expect(outcome.score).toBeCloseTo(0.8, 6);
    });

    it('is MISMATCH below the threshold', () => {
        const outcome = decideFaceCheck(face(unit(0)), [withCosine(0.2), unit(5)]);
        expect(outcome.status).toBe('MISMATCH');
        expect(outcome.score).toBeCloseTo(0.2, 6);
    });

    it('treats a score exactly at the threshold as MATCH and just below as MISMATCH', () => {
        expect(
            decideFaceCheck(face(unit(0)), [withCosine(FACE_MATCH_THRESHOLD)]).status,
        ).toBe('MATCH');
        expect(
            decideFaceCheck(face(unit(0)), [withCosine(FACE_MATCH_THRESHOLD - 0.01)])
                .status,
        ).toBe('MISMATCH');
    });

    it('skips unusable references (wrong length) instead of crashing', () => {
        expect(decideFaceCheck(face(unit()), [[1, 2]]).status).toBe('NO_REFERENCE');
        expect(decideFaceCheck(face(unit()), [[1, 2], unit()]).status).toBe('MATCH');
    });
});

describe('recordSelfServiceFaceCheck', () => {
    const params = (face: unknown, direction: 'in' | 'out' = 'in') => ({
        direction,
        record: RECORD,
        photoUrl: PHOTO,
        face,
    });

    it('stores MATCH status+score on the clock-in columns and keeps the face as a reference', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValueOnce([
            { embedding: unit(0) },
        ]);
        db.employeeFaceEmbedding.findMany.mockResolvedValueOnce([{ id: 'old' }]);
        writeCachedGallery('t1', []);

        const outcome = await recordSelfServiceFaceCheck(
            prisma,
            params(reading(unit(0))),
        );

        expect(outcome.status).toBe('MATCH');
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenNthCalledWith(1, {
            where: { employeeId: 'emp-1', modelVersion: FACE_MODEL_VERSION },
            select: { embedding: true },
        });
        expect(db.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-1' },
            data: { clockInFaceStatus: 'MATCH', clockInFaceScore: 1 },
        });
        expect(db.employeeFaceEmbedding.createMany).toHaveBeenCalledWith({
            data: [
                {
                    employeeId: 'emp-1',
                    embedding: unit(0),
                    sourcePhotoUrl: PHOTO,
                    modelVersion: FACE_MODEL_VERSION,
                    quality: 0.95,
                },
            ],
            skipDuplicates: true,
        });
        expect(db.employeeFaceEmbedding.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ['old'] } },
        });
        expect(readCachedGallery('t1')).toBeNull();
    });

    it('writes the clock-out columns for direction out', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([{ embedding: unit(0) }]);

        await recordSelfServiceFaceCheck(prisma, params(reading(unit(1)), 'out'));

        expect(db.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-1' },
            data: { clockOutFaceStatus: 'MISMATCH', clockOutFaceScore: 0 },
        });
    });

    it.each([
        ['MISMATCH', [{ embedding: unit(1) }]],
        ['NO_REFERENCE', []],
    ])('does not save a reference on %s', async (status, references) => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue(references);

        const outcome = await recordSelfServiceFaceCheck(
            prisma,
            params(reading(unit(0))),
        );

        expect(outcome.status).toBe(status);
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.deleteMany).not.toHaveBeenCalled();
    });

    it('does not save a reference on MATCH when the record has no photo URL', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([{ embedding: unit(0) }]);

        await recordSelfServiceFaceCheck(prisma, {
            ...params(reading(unit(0))),
            photoUrl: null,
        });

        expect(db.attendanceRecord.update).toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('records NO_FACE and NOT_CHECKED without loading references or saving faces', async () => {
        await recordSelfServiceFaceCheck(prisma, params({ noFace: true }));
        await recordSelfServiceFaceCheck(prisma, params(undefined));

        expect(db.employeeFaceEmbedding.findMany).not.toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(db.attendanceRecord.update).toHaveBeenNthCalledWith(1, {
            where: { id: 'rec-1' },
            data: { clockInFaceStatus: 'NO_FACE', clockInFaceScore: null },
        });
        expect(db.attendanceRecord.update).toHaveBeenNthCalledWith(2, {
            where: { id: 'rec-1' },
            data: { clockInFaceStatus: 'NOT_CHECKED', clockInFaceScore: null },
        });
    });

    it('never updates the cache of another tenant', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([{ embedding: unit(0) }]);
        writeCachedGallery('t2', []);

        await recordSelfServiceFaceCheck(prisma, params(reading(unit(0))));

        expect(readCachedGallery('t2')).not.toBeNull();
        invalidateCachedGallery('t2');
    });
});

describe('runSelfServiceFaceCheck', () => {
    const ON = { 'attendance.faceVerifySelfServiceEnabled': 'true' };
    const base = {
        direction: 'in' as const,
        record: RECORD,
        photoUrl: PHOTO,
        face: reading(unit(0)),
    };

    it('does nothing at all when the flag is off', async () => {
        await runSelfServiceFaceCheck(prisma, {}, base);
        await runSelfServiceFaceCheck(
            prisma,
            { 'attendance.faceVerifySelfServiceEnabled': 'false' },
            base,
        );

        expect(db.employeeFaceEmbedding.findMany).not.toHaveBeenCalled();
        expect(db.attendanceRecord.update).not.toHaveBeenCalled();
    });

    it('leaves clock-out columns null when there is no clock-out photo', async () => {
        await runSelfServiceFaceCheck(prisma, ON, {
            ...base,
            direction: 'out',
            photoUrl: null,
        });

        expect(db.attendanceRecord.update).not.toHaveBeenCalled();
    });

    it('checks clock-out when a clock-out photo exists', async () => {
        await runSelfServiceFaceCheck(prisma, ON, {
            ...base,
            direction: 'out',
            face: undefined,
        });

        expect(db.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-1' },
            data: { clockOutFaceStatus: 'NOT_CHECKED', clockOutFaceScore: null },
        });
    });

    it('swallows DB errors and logs only the error name/code, never the embedding', async () => {
        const failure = Object.assign(new Error('bad args: ' + unit(0).join(',')), {
            name: 'PrismaClientValidationError',
            code: 'P2000',
        });
        db.employeeFaceEmbedding.findMany.mockRejectedValue(failure);

        await expect(
            runSelfServiceFaceCheck(prisma, ON, base),
        ).resolves.toBeUndefined();

        expect(logger.error).toHaveBeenCalledTimes(1);
        const logged = JSON.stringify(vi.mocked(logger.error).mock.calls[0]);
        expect(logged).toContain('PrismaClientValidationError');
        expect(logged).toContain('P2000');
        expect(logged).not.toContain('bad args');
        expect(logged).not.toContain('"embedding"');
    });
});
