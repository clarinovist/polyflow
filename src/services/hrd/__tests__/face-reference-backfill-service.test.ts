import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
    FACE_BACKFILL_MAX_BATCH_ITEMS,
    FACE_BACKFILL_MAX_TOTAL_PHOTOS,
    FACE_BACKFILL_SCAN_LIMIT,
    FACE_EMBEDDING_DIM,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import {
    readCachedGallery,
    writeCachedGallery,
} from '@/lib/face/gallery-cache';
import { logger } from '@/lib/config/logger';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import {
    listFaceBackfillCandidates,
    parseFaceBackfillItem,
    saveFaceBackfillBatch,
} from '../face-reference-backfill-service';

const mocks = vi.hoisted(() => ({ prune: vi.fn() }));

vi.mock('@/lib/core/prisma', () => ({ getTenantIdFromContext: () => 'other-context-tenant' }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../kiosk-face-service', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../kiosk-face-service')>()),
    pruneOldEmbeddings: mocks.prune,
}));

const db = {
    attendanceRecord: { findMany: vi.fn() },
    employeeFaceEmbedding: { findMany: vi.fn(), createMany: vi.fn() },
};
const prisma = db as unknown as PrismaClient;

const photo = (employeeId: string, name: string) =>
    `/api/images/t/attendance/${employeeId}/${name}.jpg`;
const axis = (index: number) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));
/** Vektor satuan dengan cosine tepat `cosine` terhadap axis(0). */
function withCosine(cosine: number): number[] {
    const v = new Array<number>(FACE_EMBEDDING_DIM).fill(0);
    v[0] = cosine;
    v[1] = Math.sqrt(1 - cosine * cosine);
    return v;
}

const scanned = (employeeId: string, name: string, url: string | null) => ({
    employeeId,
    clockInPhotoUrl: url,
    employee: { name },
});

beforeEach(() => {
    vi.clearAllMocks();
    db.attendanceRecord.findMany.mockResolvedValue([]);
    db.employeeFaceEmbedding.findMany.mockResolvedValue([]);
    db.employeeFaceEmbedding.createMany.mockImplementation(
        async ({ data }: { data: unknown[] }) => ({ count: data.length }),
    );
});

describe('listFaceBackfillCandidates', () => {
    it('queries only ACTIVE employees, PRESENT kiosk/self-service selfies, newest first', async () => {
        await listFaceBackfillCandidates(prisma);

        const args = db.attendanceRecord.findMany.mock.calls[0][0];
        expect(args.where).toMatchObject({
            status: 'PRESENT',
            source: { in: ['KIOSK', 'SELF_SERVICE'] },
            employee: { status: 'ACTIVE' },
        });
        expect(args.orderBy).toEqual({ clockInAt: 'desc' });
        expect(args.take).toBe(FACE_BACKFILL_SCAN_LIMIT);
    });

    it('leaves out selfies already judged MISMATCH, but keeps rows with no face status (null-safe)', async () => {
        await listFaceBackfillCandidates(prisma);

        const args = db.attendanceRecord.findMany.mock.calls[0][0];
        expect(args.where.OR).toEqual([
            { clockInFaceStatus: null },
            { clockInFaceStatus: { not: 'MISMATCH' } },
        ]);
    });

    it('keeps at most the 10 newest valid photos per employee, in order', async () => {
        const rows = Array.from({ length: 12 }, (_, i) =>
            scanned('e1', 'Budi', photo('e1', `p${i}`)),
        );
        db.attendanceRecord.findMany.mockResolvedValue(rows);

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0].photoUrls).toEqual(
            Array.from({ length: 10 }, (_, i) => photo('e1', `p${i}`)),
        );
        expect(result.photoCount).toBe(10);
        expect(result.employeeCount).toBe(1);
    });

    it('drops invalid urls and duplicates', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            scanned('e1', 'Budi', 'https://evil.example/x.jpg'),
            scanned('e1', 'Budi', '/api/images/t/attendance/e1/../x.jpg'),
            scanned('e1', 'Budi', null),
            scanned('e1', 'Budi', photo('e1', 'a')),
            scanned('e1', 'Budi', photo('e1', 'a')),
        ]);

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.candidates[0].photoUrls).toEqual([photo('e1', 'a')]);
    });

    it('excludes urls that already have an embedding for the current model', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            scanned('e1', 'Budi', photo('e1', 'a')),
            scanned('e1', 'Budi', photo('e1', 'b')),
            scanned('e2', 'Ani', photo('e2', 'c')),
        ]);
        db.employeeFaceEmbedding.findMany.mockResolvedValue([
            { employeeId: 'e1', sourcePhotoUrl: photo('e1', 'a') },
            { employeeId: 'e2', sourcePhotoUrl: photo('e2', 'c') },
        ]);

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.candidates).toEqual([
            { employeeId: 'e1', employeeName: 'Budi', photoUrls: [photo('e1', 'b')] },
        ]);
        const where = db.employeeFaceEmbedding.findMany.mock.calls[0][0].where;
        expect(where.modelVersion).toBe(FACE_MODEL_VERSION);
    });

    it('picks the newest 10 before excluding, so a finished run lists nothing', async () => {
        const urls = Array.from({ length: 12 }, (_, i) => photo('e1', `p${i}`));
        db.attendanceRecord.findMany.mockResolvedValue(
            urls.map((u) => scanned('e1', 'Budi', u)),
        );
        db.employeeFaceEmbedding.findMany.mockResolvedValue(
            urls.slice(0, 10).map((u) => ({ employeeId: 'e1', sourcePhotoUrl: u })),
        );

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.candidates).toEqual([]);
        expect(result.isPartial).toBe(false);
    });

    it('sorts by employee name and flags a partial listing at the total cap', async () => {
        const employees = Array.from({ length: 101 }, (_, i) => `e${i}`);
        const rows = employees.flatMap((id) =>
            Array.from({ length: 10 }, (_, i) =>
                scanned(id, id, photo(id, `p${i}`)),
            ),
        );
        db.attendanceRecord.findMany.mockResolvedValue(rows);

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.photoCount).toBe(FACE_BACKFILL_MAX_TOTAL_PHOTOS);
        expect(result.employeeCount).toBe(100);
        expect(result.isPartial).toBe(true);
        const names = result.candidates.map((c) => c.employeeName);
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'id')));
    });

    it('flags a partial listing when the scan limit is reached', async () => {
        db.attendanceRecord.findMany.mockResolvedValue(
            Array.from({ length: FACE_BACKFILL_SCAN_LIMIT }, () =>
                scanned('e1', 'Budi', photo('e1', 'same')),
            ),
        );

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.isPartial).toBe(true);
    });

    it('limits the scan to one employee when employeeId is given', async () => {
        await listFaceBackfillCandidates(prisma, { employeeId: 'e9' });

        const args = db.attendanceRecord.findMany.mock.calls[0][0];
        expect(args.where).toMatchObject({ employeeId: 'e9', status: 'PRESENT' });
    });

    it('scans every employee when no employeeId is given', async () => {
        await listFaceBackfillCandidates(prisma);

        const args = db.attendanceRecord.findMany.mock.calls[0][0];
        expect(args.where).not.toHaveProperty('employeeId');
    });

    it('leaves out the excluded photo before taking the newest 10', async () => {
        const rows = Array.from({ length: 11 }, (_, i) =>
            scanned('e1', 'Budi', photo('e1', `p${i}`)),
        );
        db.attendanceRecord.findMany.mockResolvedValue(rows);

        const result = await listFaceBackfillCandidates(prisma, {
            excludePhotoUrl: photo('e1', 'p0'),
        });

        expect(result.candidates[0].photoUrls).toEqual(
            Array.from({ length: 10 }, (_, i) => photo('e1', `p${i + 1}`)),
        );
    });

    it('breaks name ties by employee id so the order is stable', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            scanned('e2', 'Budi', photo('e2', 'a')),
            scanned('e1', 'Budi', photo('e1', 'a')),
        ]);

        const result = await listFaceBackfillCandidates(prisma);

        expect(result.candidates.map((c) => c.employeeId)).toEqual(['e1', 'e2']);
    });

    it('skips the existing-embedding query when there are no records', async () => {
        const result = await listFaceBackfillCandidates(prisma);

        expect(result).toEqual({
            candidates: [],
            employeeCount: 0,
            photoCount: 0,
            isPartial: false,
        });
        expect(db.employeeFaceEmbedding.findMany).not.toHaveBeenCalled();
    });
});

describe('parseFaceBackfillItem', () => {
    const valid = {
        employeeId: 'e1',
        photoUrl: photo('e1', 'a'),
        embedding: axis(0),
        quality: 0.9,
    };

    it('accepts a valid item', () => {
        expect(parseFaceBackfillItem(valid)).toEqual(valid);
    });

    it.each([
        ['not an object', 'x'],
        ['missing employee', { ...valid, employeeId: '' }],
        ['external url', { ...valid, photoUrl: 'https://evil.example/a.jpg' }],
        ['short embedding', { ...valid, embedding: [1, 0] }],
        ['unnormalized embedding', { ...valid, embedding: axis(0).map((v) => v * 3) }],
        ['quality above 1', { ...valid, quality: 1.5 }],
        ['quality NaN', { ...valid, quality: Number.NaN }],
        ['quality string', { ...valid, quality: '0.9' }],
    ])('rejects %s', (_label, input) => {
        expect(parseFaceBackfillItem(input)).toBeNull();
    });
});

describe('saveFaceBackfillBatch', () => {
    const item = (employeeId: string, name: string, embedding: number[]) => ({
        employeeId,
        photoUrl: photo(employeeId, name),
        embedding,
        quality: 0.9,
    });
    const record = (employeeId: string, name: string, at = new Date('2026-12-01T01:00:00Z')) => ({
        employeeId,
        clockInPhotoUrl: photo(employeeId, name),
        clockOutPhotoUrl: null,
        clockInAt: at,
        clockOutAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
    });

    it('rejects a batch larger than the limit', async () => {
        const items = Array.from({ length: FACE_BACKFILL_MAX_BATCH_ITEMS + 1 }, (_, i) =>
            item('e1', `p${i}`, axis(0)),
        );

        await expect(saveFaceBackfillBatch(prisma, 't1', items)).rejects.toBeInstanceOf(
            ValidationError,
        );
        expect(db.attendanceRecord.findMany).not.toHaveBeenCalled();
    });

    it('rejects a non-array payload', async () => {
        await expect(
            saveFaceBackfillBatch(prisma, 't1', { not: 'an array' }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it('counts malformed items as invalid without touching the database', async () => {
        const result = await saveFaceBackfillBatch(prisma, 't1', [
            { ...item('e1', 'a', axis(0)), embedding: [1, 0] },
            null,
        ]);

        expect(result).toEqual({
            saved: 0,
            alreadySaved: 0,
            rejectedInconsistent: 0,
            rejectedInvalid: 2,
        });
        expect(db.attendanceRecord.findMany).not.toHaveBeenCalled();
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('rejects a forged employee-photo pair (photo belongs to nobody or someone else)', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e2', 'a')]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
        ]);

        expect(result.rejectedInvalid).toBe(1);
        expect(result.saved).toBe(0);
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('verifies pairs against ACTIVE employees via clock-in or clock-out photos', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([]);

        await saveFaceBackfillBatch(prisma, 't1', [item('e1', 'a', axis(0))]);

        const where = db.attendanceRecord.findMany.mock.calls[0][0].where;
        expect(where.employee).toEqual({ status: 'ACTIVE' });
        expect(where.employeeId).toEqual({ in: ['e1'] });
        expect(where.OR).toEqual([
            { clockInPhotoUrl: { in: [photo('e1', 'a')] } },
            { clockOutPhotoUrl: { in: [photo('e1', 'a')] } },
        ]);
    });

    it('accepts a clock-out photo and uses its time', async () => {
        const out = new Date('2026-12-02T09:00:00Z');
        db.attendanceRecord.findMany.mockResolvedValue([
            {
                employeeId: 'e1',
                clockInPhotoUrl: null,
                clockOutPhotoUrl: photo('e1', 'out'),
                clockInAt: null,
                clockOutAt: out,
                createdAt: new Date('2026-12-01T00:00:00Z'),
            },
        ]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'out', axis(0)),
        ]);

        expect(result.saved).toBe(1);
        const data = db.employeeFaceEmbedding.createMany.mock.calls[0][0].data;
        expect(data[0].createdAt).toEqual(out);
    });

    it('saves verified items with the photo time as createdAt and server-trusted fields', async () => {
        const at = new Date('2026-11-20T02:00:00Z');
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'a', at)]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
        ]);

        expect(result).toEqual({
            saved: 1,
            alreadySaved: 0,
            rejectedInconsistent: 0,
            rejectedInvalid: 0,
        });
        expect(db.employeeFaceEmbedding.createMany).toHaveBeenCalledWith({
            data: [
                {
                    employeeId: 'e1',
                    embedding: axis(0),
                    sourcePhotoUrl: photo('e1', 'a'),
                    modelVersion: FACE_MODEL_VERSION,
                    quality: 0.9,
                    createdAt: at,
                },
            ],
            skipDuplicates: true,
        });
    });

    it('rejects a duplicate pair inside the same batch', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'a')]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
            item('e1', 'a', axis(0)),
        ]);

        expect(result.saved).toBe(1);
        expect(result.rejectedInvalid).toBe(1);
    });

    it('drops a stand-in selfie (titipan) that disagrees with the other faces', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            record('e1', 'a'),
            record('e1', 'b'),
            record('e1', 'c'),
            record('e1', 'x'),
        ]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
            item('e1', 'b', withCosine(0.9)),
            item('e1', 'c', withCosine(0.8)),
            item('e1', 'x', axis(50)),
        ]);

        expect(result.saved).toBe(3);
        expect(result.rejectedInconsistent).toBe(1);
        const saved = db.employeeFaceEmbedding.createMany.mock.calls[0][0].data;
        expect(saved.map((d: { sourcePhotoUrl: string }) => d.sourcePhotoUrl)).not.toContain(
            photo('e1', 'x'),
        );
    });

    it('also judges new embeddings against the existing references of the employee', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'new')]);
        db.employeeFaceEmbedding.findMany.mockResolvedValue([
            { employeeId: 'e1', sourcePhotoUrl: photo('e1', 'old1'), embedding: axis(0) },
            { employeeId: 'e1', sourcePhotoUrl: photo('e1', 'old2'), embedding: withCosine(0.9) },
        ]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'new', axis(60)),
        ]);

        expect(result.rejectedInconsistent).toBe(1);
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('keeps everything when too little data exists to judge (<3 embeddings)', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            record('e1', 'a'),
            record('e1', 'b'),
        ]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
            item('e1', 'b', axis(70)),
        ]);

        expect(result.saved).toBe(2);
        expect(result.rejectedInconsistent).toBe(0);
    });

    it('is idempotent: urls that already have an embedding are skipped, not rewritten', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'a')]);
        db.employeeFaceEmbedding.findMany.mockResolvedValue([
            { employeeId: 'e1', sourcePhotoUrl: photo('e1', 'a'), embedding: axis(0) },
        ]);

        const result = await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
        ]);

        expect(result).toEqual({
            saved: 0,
            alreadySaved: 1,
            rejectedInconsistent: 0,
            rejectedInvalid: 0,
        });
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(mocks.prune).not.toHaveBeenCalled();
    });

    it('prunes each affected employee once and invalidates the tenant gallery cache', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([
            record('e1', 'a'),
            record('e1', 'b'),
            record('e2', 'c'),
        ]);
        writeCachedGallery('t1', []);
        expect(readCachedGallery('t1')).not.toBeNull();

        await saveFaceBackfillBatch(prisma, 't1', [
            item('e1', 'a', axis(0)),
            item('e1', 'b', axis(1)),
            item('e2', 'c', axis(2)),
        ]);

        expect(mocks.prune.mock.calls.map((c) => c[1]).sort()).toEqual(['e1', 'e2']);
        expect(readCachedGallery('t1')).toBeNull();
    });

    it('invalidates the explicit tenant key, not the one from the request context', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'a')]);
        writeCachedGallery('t1', []);
        writeCachedGallery('other-context-tenant', []);

        await saveFaceBackfillBatch(prisma, 't1', [item('e1', 'a', axis(0))]);

        expect(readCachedGallery('t1')).toBeNull();
        expect(readCachedGallery('other-context-tenant')).not.toBeNull();
    });

    it('does not invalidate the cache when nothing was saved', async () => {
        writeCachedGallery('t1', []);

        await saveFaceBackfillBatch(prisma, 't1', [item('e1', 'a', axis(0))]);

        expect(readCachedGallery('t1')).not.toBeNull();
        writeCachedGallery('t1', []);
    });

    it('turns a database failure into a generic error without leaking the embedding', async () => {
        db.attendanceRecord.findMany.mockResolvedValue([record('e1', 'a')]);
        const leaky = Object.assign(
            new Error(`Invalid createMany args: embedding ${JSON.stringify(axis(0))}`),
            { code: 'P2002' },
        );
        db.employeeFaceEmbedding.createMany.mockRejectedValue(leaky);

        await expect(
            saveFaceBackfillBatch(prisma, 't1', [item('e1', 'a', axis(0))]),
        ).rejects.toBeInstanceOf(BusinessRuleError);

        const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
        expect(logged).toContain('P2002');
        expect(logged).not.toContain('"embedding');
        expect(logged).not.toContain('0,0,0');
    });
});

describe('saveFaceBackfillBatch with HRD photos', () => {
    const item = (name: string, embedding: number[]) => ({
        employeeId: 'e1',
        photoUrl: photo('e1', name),
        embedding,
        quality: 0.9,
    });
    const hrdRow = {
        employeeId: 'e1',
        sourcePhotoUrl: '/api/images/t/hrd-docs/face/e1/h.jpg',
        embedding: axis(0),
        source: 'HRD_UPLOAD',
    };

    beforeEach(() => {
        db.attendanceRecord.findMany.mockResolvedValue(
            ['a', 'b'].map((name) => ({
                employeeId: 'e1',
                clockInPhotoUrl: photo('e1', name),
                clockOutPhotoUrl: null,
                clockInAt: new Date('2026-12-01T01:00:00Z'),
                clockOutAt: null,
                createdAt: new Date('2026-12-01T00:00:00Z'),
            })),
        );
    });

    it('one HRD photo rejects another person even while the set is smaller than 3', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([hrdRow]);

        const summary = await saveFaceBackfillBatch(prisma, 't1', [
            item('a', axis(40)),
        ]);

        expect(summary).toMatchObject({ saved: 0, rejectedInconsistent: 1 });
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('keeps only the selfies that match an HRD photo', async () => {
        db.employeeFaceEmbedding.findMany.mockResolvedValue([hrdRow]);

        const summary = await saveFaceBackfillBatch(prisma, 't1', [
            item('a', withCosine(0.8)),
            item('b', axis(40)),
        ]);

        expect(summary).toMatchObject({ saved: 1, rejectedInconsistent: 1 });
        const { data } = db.employeeFaceEmbedding.createMany.mock.calls[0][0];
        expect(data).toEqual([
            expect.objectContaining({ sourcePhotoUrl: photo('e1', 'a') }),
        ]);
    });

    it('accepts a matching selfie even when older selfies disagree with it', async () => {
        const stale = (name: string) => ({
            employeeId: 'e1',
            sourcePhotoUrl: photo('e1', name),
            embedding: axis(40),
            source: 'ATTENDANCE',
        });
        db.employeeFaceEmbedding.findMany.mockResolvedValue([
            hrdRow,
            stale('x'),
            stale('y'),
            stale('z'),
        ]);

        const summary = await saveFaceBackfillBatch(prisma, 't1', [
            item('a', axis(0)),
        ]);

        expect(summary).toMatchObject({ saved: 1, rejectedInconsistent: 0 });
    });
});
