import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
    FACE_EMBEDDING_DIM,
    FACE_MAX_EMBEDDINGS_PER_EMPLOYEE,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import { invalidateCachedGallery } from '@/lib/face/gallery-cache';
import {
    isFaceSuggestEnabled,
    logKioskFaceSuggestion,
    pruneOldEmbeddings,
    suggestEmployeesByFace,
} from '../kiosk-face-service';

vi.mock('@/lib/core/prisma', () => ({ getTenantIdFromContext: () => 't1' }));

const db = {
    employeeFaceEmbedding: {
        findMany: vi.fn(),
        createMany: vi.fn(),
        deleteMany: vi.fn(),
    },
    kioskFaceSuggestionLog: { create: vi.fn() },
};
const prisma = db as unknown as PrismaClient;

const unit = (index = 0) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));
const row = (employeeId: string, embedding: number[]) => ({
    employeeId,
    embedding,
    employee: { name: `Nama ${employeeId}`, code: `K-${employeeId}` },
});

beforeEach(() => {
    vi.clearAllMocks();
    invalidateCachedGallery('t1');
    invalidateCachedGallery('t2');
    db.employeeFaceEmbedding.findMany.mockResolvedValue([]);
    db.employeeFaceEmbedding.createMany.mockResolvedValue({ count: 1 });
});

describe('isFaceSuggestEnabled', () => {
    it('is on only for the literal string true', () => {
        expect(isFaceSuggestEnabled({ 'attendance.faceSuggestEnabled': 'true' })).toBe(true);
        expect(isFaceSuggestEnabled({ 'attendance.faceSuggestEnabled': 'false' })).toBe(false);
        expect(isFaceSuggestEnabled({ 'attendance.faceSuggestEnabled': null })).toBe(false);
        expect(isFaceSuggestEnabled({})).toBe(false);
    });
});

describe('suggestEmployeesByFace', () => {
    it('matches against ACTIVE employees of the current model version only', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([
            row('a', unit(0)),
            row('b', unit(1)),
        ]);

        const result = await suggestEmployeesByFace(prisma, 't1', unit(0));

        expect(result.map((r) => r.employeeId)).toEqual(['a']);
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    modelVersion: FACE_MODEL_VERSION,
                    employee: { status: 'ACTIVE' },
                },
            }),
        );
    });

    it('caches the gallery per tenant', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([row('a', unit(0))]);

        await suggestEmployeesByFace(prisma, 't1', unit(0));
        await suggestEmployeesByFace(prisma, 't1', unit(0));
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenCalledTimes(1);

        await suggestEmployeesByFace(prisma, 't2', unit(0));
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenCalledTimes(2);
    });
});

describe('logKioskFaceSuggestion', () => {
    const params = (face: unknown = { embedding: unit(), quality: 0.95 }) => ({
        employeeId: 'emp-1',
        face,
    });

    it('logs the accuracy sample from the client suggestion data', async () => {
        await logKioskFaceSuggestion(
            prisma,
            params({
                embedding: unit(),
                quality: 0.95,
                suggestedEmployeeId: 'emp-2',
                suggestedScore: 0.5,
            }),
        );

        expect(db.kioskFaceSuggestionLog.create).toHaveBeenCalledWith({
            data: {
                actualEmployeeId: 'emp-1',
                suggestedEmployeeId: 'emp-2',
                suggestedScore: 0.5,
                modelVersion: FACE_MODEL_VERSION,
            },
        });
    });

    it('logs a null prediction when nothing was suggested', async () => {
        await logKioskFaceSuggestion(prisma, params());

        expect(db.kioskFaceSuggestionLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                suggestedEmployeeId: null,
                suggestedScore: null,
            }),
        });
    });

    it('never stores the client embedding or touches the reference table', async () => {
        await logKioskFaceSuggestion(prisma, params());

        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects an invalid payload before touching the database', async () => {
        await expect(
            logKioskFaceSuggestion(prisma, params({ embedding: [1, 2, 3], quality: 1 })),
        ).rejects.toThrow();
        expect(db.kioskFaceSuggestionLog.create).not.toHaveBeenCalled();
    });
});

describe('pruneOldEmbeddings', () => {
    it('keeps only the newest selfie embeddings, never HRD photos', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([{ id: 'old-1' }]);

        await pruneOldEmbeddings(prisma, 'emp-1');

        expect(db.employeeFaceEmbedding.findMany).toHaveBeenCalledWith({
            where: {
                employeeId: 'emp-1',
                modelVersion: FACE_MODEL_VERSION,
                source: 'ATTENDANCE',
            },
            orderBy: { createdAt: 'desc' },
            skip: FACE_MAX_EMBEDDINGS_PER_EMPLOYEE,
            select: { id: true },
        });
        expect(db.employeeFaceEmbedding.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ['old-1'] } },
        });
    });

    it('does not delete anything when nothing is stale', async () => {
        await pruneOldEmbeddings(prisma, 'emp-1');

        expect(db.employeeFaceEmbedding.deleteMany).not.toHaveBeenCalled();
    });
});
