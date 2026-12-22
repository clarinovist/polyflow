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
    recordSelfServiceFaceCheck,
    type FaceCheckInput,
} from '../self-service-face-service';

// Konteks request menunjuk tenant lain: kunci cache harus berasal dari parameter.
vi.mock('@/lib/core/prisma', () => ({
    getTenantIdFromContext: () => 'context-tenant',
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

const reading = (embedding: number[]): FaceCheckInput => ({
    kind: 'reading',
    embedding,
    quality: 0.95,
});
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

describe('decideFaceCheck', () => {
    const face = reading;

    it('is NOT_CHECKED when the server could not read the selfie', () => {
        expect(decideFaceCheck({ kind: 'missing' }, [unit()])).toEqual({
            status: 'NOT_CHECKED',
            score: null,
        });
    });

    it('is NO_FACE when the server saw no single face', () => {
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
    const params = (face: FaceCheckInput) => ({
        tenantKey: 't1',
        record: RECORD,
        photoUrl: PHOTO,
        face,
    });

    it('stores MATCH status+score on the clock-in columns and keeps the face as a reference', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValueOnce([
            { embedding: unit(0) },
        ]);
        // Foto HRD dibaca tepat sebelum insert: tidak ada.
        db.employeeFaceEmbedding.findMany.mockResolvedValueOnce([]);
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
        await recordSelfServiceFaceCheck(prisma, params({ kind: 'noFace' }));
        await recordSelfServiceFaceCheck(prisma, params({ kind: 'missing' }));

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

    it('invalidates only the explicit tenant key, not the request-context tenant', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([{ embedding: unit(0) }]);
        writeCachedGallery('t1', []);
        writeCachedGallery('context-tenant', []);

        await recordSelfServiceFaceCheck(prisma, params(reading(unit(0))));

        expect(readCachedGallery('t1')).toBeNull();
        expect(readCachedGallery('context-tenant')).not.toBeNull();
        invalidateCachedGallery('context-tenant');
    });
});

describe('recordSelfServiceFaceCheck with HRD photos', () => {
    const run = (embedding: number[]) =>
        recordSelfServiceFaceCheck(prisma, {
            tenantKey: 't1',
            record: RECORD,
            photoUrl: PHOTO,
            face: reading(embedding),
        });

    it('keeps the MATCH status but does not save a selfie that no HRD photo agrees with', async () => {
        // Referensi campuran cocok, foto HRD tidak.
        db.employeeFaceEmbedding.findMany
            .mockResolvedValueOnce([{ embedding: unit(9) }])
            .mockResolvedValueOnce([{ embedding: unit(0) }]);

        const outcome = await run(unit(9));

        expect(outcome.status).toBe('MATCH');
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenNthCalledWith(2, {
            where: {
                employeeId: 'emp-1',
                modelVersion: FACE_MODEL_VERSION,
                source: 'HRD_UPLOAD',
            },
            select: { embedding: true },
        });
    });

    it('saves a selfie that matches an HRD photo', async () => {
        db.employeeFaceEmbedding.findMany
            .mockResolvedValueOnce([{ embedding: unit(0) }])
            .mockResolvedValueOnce([{ embedding: unit(0) }]);

        await run(withCosine(0.8));

        expect(db.employeeFaceEmbedding.createMany).toHaveBeenCalledTimes(1);
    });
});
