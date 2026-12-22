import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { FaceReading } from '@/lib/face/browser/face-engine';
import {
    FACE_EMBEDDING_DIM,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import {
    readCachedGallery,
    writeCachedGallery,
} from '@/lib/face/gallery-cache';
import { logger } from '@/lib/config/logger';
import { contentFingerprint } from '@/lib/storage/r2';
import {
    deleteHrdFacePhoto,
    enrollFacePhoto,
    listFaceEnrollment,
    UnreadableFaceImageError,
    type FaceEnrollmentDeps,
} from '../face-enrollment-service';

const mocks = vi.hoisted(() => ({ logActivity: vi.fn() }));

vi.mock('@/lib/core/prisma', () => ({
    getTenantIdFromContext: () => 'context-tenant',
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: mocks.logActivity }));

const axis = (index: number) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));
const reading = (embedding = axis(0), faceCount = 1): FaceReading => ({
    embedding,
    quality: 0.97,
    faceCount,
    secondFaceAreaRatio: 0,
});

interface Row {
    id: string;
    employeeId: string;
    source: 'ATTENDANCE' | 'HRD_UPLOAD';
    embedding: number[];
    sourcePhotoUrl: string;
    employee: { name: string; code: string };
}

const row = (
    id: string,
    overrides: Partial<Row> & { embedding?: number[] } = {},
): Row => ({
    id,
    employeeId: 'e1',
    source: 'ATTENDANCE',
    embedding: axis(0),
    sourcePhotoUrl: `/api/images/acme/attendance/e1/${id}.jpg`,
    employee: { name: 'Karyawan Uji', code: 'K-1' },
    ...overrides,
});
const hrdRow = (id: string, embedding = axis(0), name = `${id}-aaaaaaaaaaaa`) =>
    row(id, {
        source: 'HRD_UPLOAD',
        embedding,
        sourcePhotoUrl: `/api/images/acme/hrd-docs/face/e1/${name}.jpg`,
    });

/** Baris milik e1; baris karyawan lain hanya muncul pada query galeri. */
let ownRows: Row[] = [];
let otherRows: Row[] = [];
const order: string[] = [];

const tx = {
    $queryRaw: vi.fn(),
    employeeFaceEmbedding: {
        findMany: vi.fn(),
        create: vi.fn(),
        deleteMany: vi.fn(),
    },
};
const db = {
    $transaction: vi.fn(),
    employee: { findFirst: vi.fn(), findMany: vi.fn() },
    employeeFaceEmbedding: { findMany: vi.fn(), findFirst: vi.fn() },
};
const ctx = {
    db: db as unknown as PrismaClient,
    tenantKey: 't1',
    tenantPrefix: 'acme',
};

const deps = {
    analyze: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
} satisfies Record<keyof FaceEnrollmentDeps, unknown>;

const BYTES = Buffer.from('foto-uji');
const enroll = (confirm = false) =>
    enrollFacePhoto(deps, ctx, {
        employeeId: 'e1',
        bytes: BYTES,
        contentType: 'image/jpeg',
        userId: 'u1',
        confirm,
    });
const uploadedKey = () => deps.upload.mock.calls[0][0] as string;

beforeEach(() => {
    vi.resetAllMocks();
    ownRows = [];
    otherRows = [];
    order.length = 0;
    db.employee.findFirst.mockResolvedValue({ id: 'e1' });
    db.employeeFaceEmbedding.findMany.mockImplementation(
        async (args: { where: { employeeId?: string } }) =>
            args.where.employeeId ? ownRows : [...ownRows, ...otherRows],
    );
    db.$transaction.mockImplementation(
        async (run: (client: typeof tx) => unknown) => {
            order.push('transaction');
            return run(tx);
        },
    );
    tx.$queryRaw.mockImplementation(async () => {
        order.push('lock');
        return [{ status: 'ACTIVE' }];
    });
    tx.employeeFaceEmbedding.findMany.mockImplementation(async () => ownRows);
    tx.employeeFaceEmbedding.create.mockResolvedValue({ id: 'new-ref' });
    tx.employeeFaceEmbedding.deleteMany.mockResolvedValue({ count: 1 });
    deps.analyze.mockImplementation(async () => {
        order.push('analyze');
        return reading();
    });
    deps.upload.mockImplementation(async (key: string) => {
        order.push('upload');
        return `/api/images/${key}`;
    });
    deps.remove.mockResolvedValue(undefined);
});

describe('enrollFacePhoto: saving', () => {
    it('analyzes, stores in R2, then writes the row and audit under an employee lock', async () => {
        writeCachedGallery('t1', []);

        const result = await enroll();

        expect(result).toEqual({
            status: 'SAVED',
            removedSelfieReferences: 0,
        });
        expect(order).toEqual(['analyze', 'upload', 'transaction', 'lock']);
        expect(tx.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
        const fingerprint = contentFingerprint(BYTES);
        expect(uploadedKey()).toMatch(
            new RegExp(
                `^acme/hrd-docs/face/e1/${fingerprint}-[a-f0-9]{12}\\.jpg$`,
            ),
        );
        expect(deps.upload).toHaveBeenCalledWith(
            uploadedKey(),
            BYTES,
            'image/jpeg',
        );
        expect(tx.employeeFaceEmbedding.create).toHaveBeenCalledWith({
            data: {
                employeeId: 'e1',
                embedding: axis(0),
                sourcePhotoUrl: `/api/images/${uploadedKey()}`,
                modelVersion: FACE_MODEL_VERSION,
                quality: 0.97,
                source: 'HRD_UPLOAD',
            },
            select: { id: true },
        });
        expect(mocks.logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                tx,
                userId: 'u1',
                entityType: 'Employee',
                entityId: 'e1',
            }),
        );
        expect(readCachedGallery('t1')).toBeNull();
        expect(deps.remove).not.toHaveBeenCalled();
    });

    it('never puts a name, photo URL or embedding in the audit entry', async () => {
        await enroll();

        const audit = JSON.stringify({
            ...mocks.logActivity.mock.calls[0][0],
            tx: undefined,
        });
        expect(audit).not.toContain('/api/images');
        expect(audit).not.toContain('Karyawan Uji');
        expect(audit).not.toContain('embedding');
    });

    it('drops only the attendance references that match no HRD photo', async () => {
        ownRows = [
            row('same-1'),
            row('same-2'),
            row('stranger', { embedding: axis(30) }),
        ];

        const result = await enroll();

        expect(result).toMatchObject({ removedSelfieReferences: 1 });
        expect(tx.employeeFaceEmbedding.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ['stranger'] } },
        });
    });

    it('keeps a selfie that matches an older HRD photo but not the new one', async () => {
        ownRows = [hrdRow('old', axis(30)), row('angle', { embedding: axis(30) })];
        deps.analyze.mockResolvedValue(reading());

        const result = await enroll(true);

        expect(result).toMatchObject({ removedSelfieReferences: 0 });
        expect(tx.employeeFaceEmbedding.deleteMany).not.toHaveBeenCalled();
    });
});

describe('enrollFacePhoto: rejected before R2', () => {
    it.each([
        ['NO_FACE', null],
        ['MULTIPLE_FACES', reading(axis(0), 2)],
    ])('returns %s and stores nothing', async (status, value) => {
        deps.analyze.mockResolvedValue(value);

        await expect(enroll()).resolves.toEqual({ status });

        expect(deps.upload).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('returns UNREADABLE for a file that cannot be decoded', async () => {
        deps.analyze.mockRejectedValue(new UnreadableFaceImageError());

        await expect(enroll()).resolves.toEqual({ status: 'UNREADABLE' });
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('lets an engine failure throw instead of blaming the photo', async () => {
        deps.analyze.mockRejectedValue(new Error('engine down'));

        await expect(enroll()).rejects.toThrow('engine down');
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('rejects a duplicate before analysis and R2', async () => {
        ownRows = [
            hrdRow('h1', axis(0), `${contentFingerprint(BYTES)}-aaaaaaaaaaaa`),
        ];

        await expect(enroll()).resolves.toEqual({ status: 'DUPLICATE' });
        expect(deps.analyze).not.toHaveBeenCalled();
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('rejects a fourth HRD photo before analysis and R2', async () => {
        ownRows = [hrdRow('h1'), hrdRow('h2'), hrdRow('h3')];

        await expect(enroll(true)).resolves.toEqual({ status: 'LIMIT_REACHED' });
        expect(deps.analyze).not.toHaveBeenCalled();
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('refuses an employee who is not active in this database', async () => {
        db.employee.findFirst.mockResolvedValue(null);

        await expect(enroll()).rejects.toThrow('tidak ditemukan');
        expect(db.employee.findFirst).toHaveBeenCalledWith({
            where: { id: 'e1', status: 'ACTIVE' },
            select: { id: true },
        });
        expect(deps.analyze).not.toHaveBeenCalled();
    });
});

describe('enrollFacePhoto: confirmation', () => {
    const otherEmployee = () =>
        row('o1', {
            employeeId: 'e2',
            employee: { name: 'Rekan Uji', code: 'K-2' },
        });

    it('asks first when most selfie references disagree', async () => {
        ownRows = [
            row('a', { embedding: axis(20) }),
            row('b', { embedding: axis(21) }),
        ];

        await expect(enroll()).resolves.toEqual({
            status: 'NEEDS_CONFIRMATION',
            reasons: [{ code: 'FEW_SELFIE_MATCHES', matched: 0, total: 2 }],
        });
        expect(deps.upload).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('asks first when no existing HRD photo matches', async () => {
        ownRows = [hrdRow('h1', axis(20))];

        await expect(enroll()).resolves.toMatchObject({
            status: 'NEEDS_CONFIRMATION',
            reasons: [{ code: 'NO_HRD_MATCH' }],
        });
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('names the other active employee the photo looks like', async () => {
        otherRows = [otherEmployee()];

        await expect(enroll()).resolves.toEqual({
            status: 'NEEDS_CONFIRMATION',
            reasons: [
                {
                    code: 'SIMILAR_OTHER_EMPLOYEE',
                    employeeName: 'Rekan Uji',
                },
            ],
        });
        expect(db.employeeFaceEmbedding.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    modelVersion: FACE_MODEL_VERSION,
                    employee: { status: 'ACTIVE' },
                },
            }),
        );
        expect(deps.upload).not.toHaveBeenCalled();
    });

    it('saves after explicit confirmation and records what was overridden', async () => {
        otherRows = [otherEmployee()];

        await expect(enroll(true)).resolves.toMatchObject({ status: 'SAVED' });
        expect(mocks.logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                changes: expect.objectContaining({
                    confirmedReasons: ['SIMILAR_OTHER_EMPLOYEE'],
                }),
            }),
        );
    });
});

describe('enrollFacePhoto: state changed or database failed', () => {
    const removedNewObject = () =>
        expect(deps.remove).toHaveBeenCalledWith(uploadedKey(), 'acme');

    it.each([
        ['LIMIT_REACHED', [hrdRow('h1'), hrdRow('h2'), hrdRow('h3')]],
        ['NEEDS_CONFIRMATION', [hrdRow('h1', axis(20))]],
    ])(
        'rechecks under the lock (%s) and removes the new object',
        async (status, locked) => {
            tx.employeeFaceEmbedding.findMany.mockResolvedValue(locked);

            await expect(enroll()).resolves.toMatchObject({ status });

            expect(tx.employeeFaceEmbedding.create).not.toHaveBeenCalled();
            removedNewObject();
        },
    );

    it('removes the object when the employee was deactivated meanwhile', async () => {
        tx.$queryRaw.mockResolvedValue([{ status: 'INACTIVE' }]);

        await expect(enroll()).rejects.toThrow('tidak ditemukan');

        expect(tx.employeeFaceEmbedding.create).not.toHaveBeenCalled();
        removedNewObject();
    });

    it('removes the object and keeps the cache when the transaction fails', async () => {
        mocks.logActivity.mockRejectedValue(new Error('db down'));
        writeCachedGallery('t1', []);

        await expect(enroll()).rejects.toThrow('db down');

        removedNewObject();
        expect(readCachedGallery('t1')).not.toBeNull();
    });

    it('keeps the original error when the R2 cleanup also fails, and logs no URL', async () => {
        db.$transaction.mockRejectedValue(new Error('db down'));
        deps.remove.mockRejectedValue(new Error('r2 down /api/images/secret'));

        await expect(enroll()).rejects.toThrow('db down');

        expect(logger.warn).toHaveBeenCalled();
        expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
            '/api/images',
        );
    });
});

describe('deleteHrdFacePhoto', () => {
    const photo = {
        employeeId: 'e1',
        sourcePhotoUrl:
            '/api/images/acme/hrd-docs/face/e1/0123456789abcdef-aaaaaaaaaaaa.jpg',
    };
    const remove = () =>
        deleteHrdFacePhoto(deps, ctx, { photoId: 'p1', userId: 'u1' });

    beforeEach(() => {
        db.employeeFaceEmbedding.findFirst.mockResolvedValue(photo);
    });

    it('removes the R2 object first, then the row with its audit entry', async () => {
        deps.remove.mockImplementation(async () => {
            order.push('remove');
        });
        writeCachedGallery('t1', []);

        await remove();

        expect(db.employeeFaceEmbedding.findFirst).toHaveBeenCalledWith({
            where: { id: 'p1', source: 'HRD_UPLOAD' },
            select: { employeeId: true, sourcePhotoUrl: true },
        });
        expect(order).toEqual(['remove', 'transaction']);
        expect(deps.remove).toHaveBeenCalledWith(
            photo.sourcePhotoUrl.replace('/api/images/', ''),
            'acme',
        );
        expect(tx.employeeFaceEmbedding.deleteMany).toHaveBeenCalledWith({
            where: { id: 'p1', source: 'HRD_UPLOAD' },
        });
        expect(mocks.logActivity).toHaveBeenCalledWith(
            expect.objectContaining({ tx, userId: 'u1', entityId: 'e1' }),
        );
        expect(readCachedGallery('t1')).toBeNull();
    });

    it('does not touch an attendance selfie or an unknown id', async () => {
        db.employeeFaceEmbedding.findFirst.mockResolvedValue(null);

        await expect(remove()).rejects.toThrow('tidak ditemukan');

        expect(deps.remove).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('keeps the row when R2 fails, with a generic error', async () => {
        deps.remove.mockRejectedValue(new Error('r2 down'));

        await expect(remove()).rejects.toThrow('Gagal menghapus foto wajah');

        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('does not audit twice when the row is already gone', async () => {
        tx.employeeFaceEmbedding.deleteMany.mockResolvedValue({ count: 0 });

        await remove();

        expect(mocks.logActivity).not.toHaveBeenCalled();
    });
});

describe('listFaceEnrollment', () => {
    it('returns active employees with counts and HRD photos, in one query without embeddings', async () => {
        const createdAt = new Date('2026-12-22T00:00:00Z');
        db.employee.findMany.mockResolvedValue([
            {
                id: 'e1',
                name: 'Karyawan Uji',
                code: 'K-1',
                faceEmbeddings: [
                    {
                        id: 's1',
                        source: 'ATTENDANCE',
                        sourcePhotoUrl: '/api/images/acme/attendance/e1/a.jpg',
                        createdAt,
                    },
                    {
                        id: 'h1',
                        source: 'HRD_UPLOAD',
                        sourcePhotoUrl: '/api/images/acme/hrd-docs/face/e1/h.jpg',
                        createdAt,
                    },
                ],
            },
        ]);

        const result = await listFaceEnrollment(ctx.db);

        expect(result).toEqual([
            {
                id: 'e1',
                name: 'Karyawan Uji',
                code: 'K-1',
                selfieReferenceCount: 1,
                hrdPhotos: [
                    {
                        id: 'h1',
                        url: '/api/images/acme/hrd-docs/face/e1/h.jpg',
                        createdAt,
                    },
                ],
            },
        ]);
        const args = db.employee.findMany.mock.calls[0][0];
        expect(args.where).toEqual({ status: 'ACTIVE' });
        expect(args.select.faceEmbeddings.where).toEqual({
            modelVersion: FACE_MODEL_VERSION,
        });
        expect(args.select.faceEmbeddings.select).not.toHaveProperty(
            'embedding',
        );
        expect(db.employeeFaceEmbedding.findMany).not.toHaveBeenCalled();
    });
});
