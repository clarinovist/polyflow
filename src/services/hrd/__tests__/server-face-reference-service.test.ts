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
import {
    buildEmployeeReferences,
    parseBackfillCursor,
    runServerFaceBackfillChunk,
    type FaceJobContext,
    type FaceServerDeps,
} from '../server-face-reference-service';

const mocks = vi.hoisted(() => ({ prune: vi.fn() }));

vi.mock('@/lib/core/prisma', () => ({
    getTenantIdFromContext: () => 'context-tenant',
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../kiosk-face-service', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../kiosk-face-service')>()),
    pruneOldEmbeddings: mocks.prune,
}));

const db = {
    attendanceRecord: { findMany: vi.fn() },
    employeeFaceEmbedding: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        createMany: vi.fn(),
        count: vi.fn(),
    },
};
const ctx: FaceJobContext = {
    db: db as unknown as PrismaClient,
    tenantKey: 't1',
    tenantPrefix: 'acme',
};

const photo = (employeeId: string, name: string) =>
    `/api/images/acme/attendance/${employeeId}/${name}.jpg`;
const axis = (index: number) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));
const reading = (embedding: number[], faceCount = 1): FaceReading => ({
    embedding,
    quality: 0.97,
    faceCount,
    secondFaceAreaRatio: 0,
});

const scanned = (employeeId: string, name: string, url: string) => ({
    employeeId,
    clockInPhotoUrl: url,
    employee: { name },
});

const PHOTO_TIME = new Date('2026-12-01T01:00:00Z');
const verifyRow = (employeeId: string, url: string, at = PHOTO_TIME) => ({
    employeeId,
    clockInPhotoUrl: url,
    clockOutPhotoUrl: null,
    clockInAt: at,
    clockOutAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
});

/** Isi tabel absen: pemindaian kandidat dan verifikasi pasangan memakai findMany yang sama. */
function seedRecords(rows: ReturnType<typeof scanned>[]) {
    db.attendanceRecord.findMany.mockImplementation(
        async (args: { select: Record<string, unknown> }) =>
            'employee' in args.select
                ? rows
                : rows.map((r) => verifyRow(r.employeeId, r.clockInPhotoUrl)),
    );
}

function depsFor(
    readings: Record<string, FaceReading | null | Error>,
): FaceServerDeps & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        async analyzeSelfie(url, tenantPrefix) {
            calls.push(`${tenantPrefix}|${url}`);
            const result = readings[url];
            if (result instanceof Error) throw result;
            return result ?? null;
        },
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    seedRecords([]);
    db.employeeFaceEmbedding.findMany.mockResolvedValue([]);
    db.employeeFaceEmbedding.findFirst.mockResolvedValue(null);
    db.employeeFaceEmbedding.count.mockResolvedValue(0);
    db.employeeFaceEmbedding.createMany.mockImplementation(
        async ({ data }: { data: unknown[] }) => ({ count: data.length }),
    );
});

describe('buildEmployeeReferences', () => {
    it('analyzes the newest photos without an embedding and saves them with the photo time', async () => {
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'a')),
            scanned('e1', 'Budi', photo('e1', 'b')),
        ]);
        const deps = depsFor({
            [photo('e1', 'a')]: reading(axis(0)),
            [photo('e1', 'b')]: reading(axis(0)),
        });

        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
        });

        expect(report).toMatchObject({ saved: 2, noFace: 0, failedPhotos: 0 });
        expect(deps.calls).toEqual([
            `acme|${photo('e1', 'a')}`,
            `acme|${photo('e1', 'b')}`,
        ]);
        const { data } = db.employeeFaceEmbedding.createMany.mock.calls[0][0];
        expect(data).toHaveLength(2);
        expect(data[0]).toMatchObject({
            employeeId: 'e1',
            modelVersion: FACE_MODEL_VERSION,
            quality: 0.97,
            createdAt: PHOTO_TIME,
        });
    });

    it('queries only the given employee', async () => {
        await buildEmployeeReferences(depsFor({}), { ...ctx, employeeId: 'e9' });

        const where = db.attendanceRecord.findMany.mock.calls[0][0].where;
        expect(where.employeeId).toBe('e9');
    });

    it('does nothing when there is nothing to analyze', async () => {
        const deps = depsFor({});

        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
        });

        expect(report).toMatchObject({ saved: 0, noFace: 0, failedPhotos: 0 });
        expect(deps.calls).toEqual([]);
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('counts only photos with exactly one face as usable', async () => {
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'ok')),
            scanned('e1', 'Budi', photo('e1', 'none')),
            scanned('e1', 'Budi', photo('e1', 'two')),
        ]);
        const deps = depsFor({
            [photo('e1', 'ok')]: reading(axis(0)),
            [photo('e1', 'none')]: null,
            [photo('e1', 'two')]: reading(axis(1), 2),
        });

        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
        });

        expect(report).toMatchObject({ saved: 1, noFace: 2 });
        const { data } = db.employeeFaceEmbedding.createMany.mock.calls[0][0];
        expect(data.map((d: { sourcePhotoUrl: string }) => d.sourcePhotoUrl)).toEqual([
            photo('e1', 'ok'),
        ]);
    });

    it('counts a failing photo and keeps going instead of throwing', async () => {
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'bad')),
            scanned('e1', 'Budi', photo('e1', 'good')),
        ]);
        const deps = depsFor({
            [photo('e1', 'bad')]: new Error('NoSuchKey'),
            [photo('e1', 'good')]: reading(axis(0)),
        });

        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
        });

        expect(report).toMatchObject({ saved: 1, failedPhotos: 1 });
    });

    it('leaves the excluded photo out of the analysis', async () => {
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'now')),
            scanned('e1', 'Budi', photo('e1', 'old')),
        ]);
        const deps = depsFor({ [photo('e1', 'old')]: reading(axis(0)) });

        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            excludePhotoUrl: photo('e1', 'now'),
        });

        expect(deps.calls).toEqual([`acme|${photo('e1', 'old')}`]);
    });

    it('adds an included photo that is missing from the listing and has no embedding', async () => {
        seedRecords([scanned('e1', 'Budi', photo('e1', 'old'))]);
        const deps = depsFor({
            [photo('e1', 'new')]: reading(axis(0)),
            [photo('e1', 'old')]: reading(axis(0)),
        });

        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'new'),
        });

        expect(deps.calls[0]).toBe(`acme|${photo('e1', 'new')}`);
        expect(deps.calls).toHaveLength(2);
    });

    it('does not analyze an included photo twice when it is already listed', async () => {
        seedRecords([scanned('e1', 'Budi', photo('e1', 'new'))]);
        const deps = depsFor({ [photo('e1', 'new')]: reading(axis(0)) });

        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'new'),
        });

        expect(deps.calls).toHaveLength(1);
    });

    it('skips an included photo that already has an embedding or is not a valid selfie URL', async () => {
        const deps = depsFor({});
        db.employeeFaceEmbedding.findFirst.mockResolvedValue({ id: 'x' });

        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'done'),
        });
        db.employeeFaceEmbedding.findFirst.mockResolvedValue(null);
        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: 'https://evil.example/a.jpg',
        });

        expect(deps.calls).toEqual([]);
    });

    it('caps the number of analyzed photos at maxPhotos', async () => {
        seedRecords(
            Array.from({ length: 10 }, (_, i) =>
                scanned('e1', 'Budi', photo('e1', `p${i}`)),
            ),
        );
        const deps = depsFor({});

        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            maxPhotos: 3,
        });

        expect(deps.calls).toHaveLength(3);
    });

    it('rejects a stand-in selfie that disagrees with the other faces (consistency path)', async () => {
        seedRecords(
            ['a', 'b', 'c', 'x'].map((n) => scanned('e1', 'Budi', photo('e1', n))),
        );
        const deps = depsFor({
            [photo('e1', 'a')]: reading(axis(0)),
            [photo('e1', 'b')]: reading(axis(0)),
            [photo('e1', 'c')]: reading(axis(0)),
            [photo('e1', 'x')]: reading(axis(50)),
        });

        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
        });

        expect(report).toMatchObject({ saved: 3, rejectedInconsistent: 1 });
    });

    it('invalidates the explicit tenant key, not the request-context tenant', async () => {
        seedRecords([scanned('e1', 'Budi', photo('e1', 'a'))]);
        writeCachedGallery('t1', []);
        writeCachedGallery('context-tenant', []);

        await buildEmployeeReferences(
            depsFor({ [photo('e1', 'a')]: reading(axis(0)) }),
            { ...ctx, employeeId: 'e1' },
        );

        expect(readCachedGallery('t1')).toBeNull();
        expect(readCachedGallery('context-tenant')).not.toBeNull();
    });
});

describe('buildEmployeeReferences with a queue behind the kiosk', () => {
    const queued = (embedding: number[], ratio: number): FaceReading => ({
        embedding,
        quality: 0.95,
        faceCount: 2,
        secondFaceAreaRatio: ratio,
    });

    it('accepts a dominant face on the new kiosk selfie but not on old selfies', async () => {
        // Arrange
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'old')),
            scanned('e1', 'Budi', photo('e1', 'new')),
        ]);
        const deps = depsFor({
            [photo('e1', 'old')]: queued(axis(0), 0.1),
            [photo('e1', 'new')]: queued(axis(0), 0.1),
        });

        // Act
        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'new'),
        });

        // Assert
        const { data } = db.employeeFaceEmbedding.createMany.mock.calls[0][0];
        expect(data.map((row: { sourcePhotoUrl: string }) => row.sourcePhotoUrl)).toEqual([
            photo('e1', 'new'),
        ]);
        expect(report.noFace).toBe(1);
    });

    it('rejects two faces of similar size on the new kiosk selfie', async () => {
        // Arrange
        const deps = depsFor({ [photo('e1', 'new')]: queued(axis(0), 0.6) });

        // Act
        const report = await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'new'),
        });

        // Assert
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(report.noFace).toBe(1);
    });
});

describe('buildEmployeeReferences when references are established', () => {
    it('analyzes only the included photo and does not rescan old selfies', async () => {
        // Arrange
        db.employeeFaceEmbedding.count.mockResolvedValue(3);
        seedRecords([
            scanned('e1', 'Budi', photo('e1', 'old-no-face')),
            scanned('e1', 'Budi', photo('e1', 'new')),
        ]);
        const deps = depsFor({ [photo('e1', 'new')]: reading(axis(0)) });

        // Act
        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: 'e1',
            includePhotoUrl: photo('e1', 'new'),
        });

        // Assert
        expect(deps.calls).toEqual([`acme|${photo('e1', 'new')}`]);
        expect(db.employeeFaceEmbedding.count).toHaveBeenCalledWith({
            where: { employeeId: 'e1', modelVersion: FACE_MODEL_VERSION },
        });
    });

    it('still rescans old selfies while fewer than the consistency minimum exist', async () => {
        // Arrange
        db.employeeFaceEmbedding.count.mockResolvedValue(2);
        seedRecords([scanned('e1', 'Budi', photo('e1', 'old'))]);
        const deps = depsFor({ [photo('e1', 'old')]: null });

        // Act
        await buildEmployeeReferences(deps, { ...ctx, employeeId: 'e1' });

        // Assert
        expect(deps.calls).toEqual([`acme|${photo('e1', 'old')}`]);
    });
});

describe('runServerFaceBackfillChunk', () => {
    const employees = (count: number, photosEach: number) =>
        Array.from({ length: count }, (_, e) =>
            Array.from({ length: photosEach }, (_, p) =>
                scanned(`e${e}`, `Nama ${String(e).padStart(2, '0')}`, photo(`e${e}`, `p${p}`)),
            ),
        ).flat();

    it('takes whole employees up to the photo limit and returns a cursor', async () => {
        seedRecords(employees(5, 8));
        const deps = depsFor({});

        const result = await runServerFaceBackfillChunk(deps, ctx);

        // 8 + 8 = 16 <= 20, tambah 8 lagi = 24 > 20.
        expect(result.processedPhotos).toBe(16);
        expect(deps.calls).toHaveLength(16);
        expect(result.remainingPhotos).toBe(24);
        expect(result.isDone).toBe(false);
        expect(result.nextCursor).toEqual({
            employeeName: 'Nama 01',
            employeeId: 'e1',
        });
    });

    it('continues after the cursor without repeating earlier employees', async () => {
        seedRecords(employees(3, 5));
        const deps = depsFor({});

        const result = await runServerFaceBackfillChunk(deps, {
            ...ctx,
            cursor: { employeeName: 'Nama 00', employeeId: 'e0' },
        });

        expect(deps.calls.every((c) => !c.includes('/e0/'))).toBe(true);
        expect(result.processedPhotos).toBe(10);
        expect(result.isDone).toBe(true);
        expect(result.nextCursor).toBeNull();
    });

    it('always processes at least one employee even above the photo limit', async () => {
        seedRecords(employees(2, 10));

        const result = await runServerFaceBackfillChunk(depsFor({}), {
            ...ctx,
            maxPhotos: 5,
        });

        expect(result.processedPhotos).toBe(10);
        expect(result.remainingPhotos).toBe(10);
    });

    it('terminates when no photo ever yields a face (cursor advances every call)', async () => {
        // Foto tanpa wajah tidak pernah mendapat embedding, jadi daftar kandidat
        // selalu sama; hanya kursor yang membuat pengulangan berakhir.
        seedRecords(employees(7, 10));
        const deps = depsFor({});
        let cursor = null as Awaited<
            ReturnType<typeof runServerFaceBackfillChunk>
        >['nextCursor'];
        let calls = 0;
        let noFace = 0;
        let isDone = false;

        while (!isDone && calls < 50) {
            const result = await runServerFaceBackfillChunk(deps, { ...ctx, cursor });
            cursor = result.nextCursor;
            isDone = result.isDone;
            noFace += result.report.noFace;
            calls += 1;
        }

        expect(isDone).toBe(true);
        expect(calls).toBe(4);
        expect(noFace).toBe(70);
        expect(new Set(deps.calls).size).toBe(70);
    });

    it('reports an empty, finished run when nothing is pending', async () => {
        const result = await runServerFaceBackfillChunk(depsFor({}), ctx);

        expect(result).toMatchObject({
            processedPhotos: 0,
            remainingPhotos: 0,
            nextCursor: null,
            isDone: true,
            isPartial: false,
        });
        expect(db.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
    });

    it('saves usable faces and tallies the rest in the report', async () => {
        seedRecords(employees(1, 3));
        const deps = depsFor({
            [photo('e0', 'p0')]: reading(axis(0)),
            [photo('e0', 'p1')]: null,
            [photo('e0', 'p2')]: new Error('gagal'),
        });

        const result = await runServerFaceBackfillChunk(deps, ctx);

        expect(result.report).toEqual({
            saved: 1,
            alreadySaved: 0,
            rejectedInconsistent: 0,
            rejectedInvalid: 0,
            noFace: 1,
            failedPhotos: 1,
        });
    });

    it('rejects a database failure with a generic error', async () => {
        seedRecords(employees(1, 1));
        db.employeeFaceEmbedding.createMany.mockRejectedValue(new Error('boom'));

        await expect(
            runServerFaceBackfillChunk(
                depsFor({ [photo('e0', 'p0')]: reading(axis(0)) }),
                ctx,
            ),
        ).rejects.toThrow('Gagal menyimpan data wajah');
    });
});

describe('parseBackfillCursor', () => {
    it('accepts null and undefined as "start from the beginning"', () => {
        expect(parseBackfillCursor(null)).toBeNull();
        expect(parseBackfillCursor(undefined)).toBeNull();
    });

    it('accepts a well-formed cursor', () => {
        expect(
            parseBackfillCursor({ employeeName: 'Budi', employeeId: 'e1', extra: 1 }),
        ).toEqual({ employeeName: 'Budi', employeeId: 'e1' });
    });

    it.each([
        ['a string', 'x'],
        ['missing id', { employeeName: 'Budi' }],
        ['empty name', { employeeName: '', employeeId: 'e1' }],
        ['non-string id', { employeeName: 'Budi', employeeId: 5 }],
        ['oversized text', { employeeName: 'x'.repeat(201), employeeId: 'e1' }],
    ])('rejects %s', (_label, input) => {
        expect(() => parseBackfillCursor(input)).toThrow('Penanda lanjutan tidak valid');
    });
});

describe('buildEmployeeReferences with an HRD photo', () => {
    it('treats one HRD photo as established and does not rescan old selfies', async () => {
        db.employeeFaceEmbedding.count.mockResolvedValue(1);
        db.employeeFaceEmbedding.findFirst.mockResolvedValue({ id: 'hrd-1' });
        seedRecords([scanned('e1', 'Budi', photo('e1', 'old'))]);
        const deps = depsFor({});

        await buildEmployeeReferences(deps, { ...ctx, employeeId: 'e1' });

        expect(deps.calls).toEqual([]);
        expect(db.employeeFaceEmbedding.findFirst).toHaveBeenCalledWith({
            where: {
                employeeId: 'e1',
                modelVersion: FACE_MODEL_VERSION,
                source: 'HRD_UPLOAD',
            },
            select: { id: true },
        });
    });
});
