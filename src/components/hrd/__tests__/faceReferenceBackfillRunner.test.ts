import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    FACE_BACKFILL_MAX_BATCH_ITEMS,
    STORED_SELFIE_IS_MIRRORED,
} from '@/lib/face/constants';
import type { FaceBackfillListing } from '@/lib/face/backfill-types';
import {
    BackfillError,
    EMPTY_BACKFILL_REPORT,
    runFaceBackfill,
    type BackfillDeps,
} from '../faceReferenceBackfillRunner';

const mocks = vi.hoisted(() => ({
    listCandidates: vi.fn(),
    saveBatch: vi.fn(),
    createEngine: vi.fn(),
    loadImage: vi.fn(),
    analyzeImage: vi.fn(),
    dispose: vi.fn(),
    close: vi.fn(),
}));

const deps: BackfillDeps = {
    listCandidates: () => mocks.listCandidates(),
    saveBatch: (items) => mocks.saveBatch(items),
    createEngine: () => mocks.createEngine(),
    loadImage: (url) => mocks.loadImage(url),
};

const url = (id: string, n: number) => `/api/images/t/attendance/${id}/${n}.jpg`;
const listing = (
    entries: Array<[string, number]>,
    extra: Partial<FaceBackfillListing> = {},
): FaceBackfillListing => ({
    candidates: entries.map(([id, count]) => ({
        employeeId: id,
        employeeName: id,
        photoUrls: Array.from({ length: count }, (_, n) => url(id, n)),
    })),
    employeeCount: entries.length,
    photoCount: entries.reduce((sum, [, count]) => sum + count, 0),
    isPartial: false,
    ...extra,
});
const READING = { embedding: [1, 0], quality: 0.95, faceCount: 1 };
const SUMMARY = {
    saved: 0,
    alreadySaved: 0,
    rejectedInconsistent: 0,
    rejectedInvalid: 0,
};

const options = (isCancelled = () => false) => ({
    onProgress: vi.fn(),
    isCancelled,
});

beforeEach(() => {
    vi.clearAllMocks();
    mocks.createEngine.mockResolvedValue({
        analyzeImage: mocks.analyzeImage,
        dispose: mocks.dispose,
    });
    mocks.dispose.mockResolvedValue(undefined);
    mocks.analyzeImage.mockResolvedValue(READING);
    mocks.loadImage.mockResolvedValue({ close: mocks.close });
    mocks.saveBatch.mockImplementation(async (items: unknown[]) => ({
        success: true,
        data: { ...SUMMARY, saved: items.length },
    }));
});

describe('runFaceBackfill', () => {
    it('throws a readable error when the candidate list cannot be loaded', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: false,
            error: 'Unauthorized: Hanya admin atau HRD',
        });

        await expect(runFaceBackfill(deps, options())).rejects.toThrow(
            'Unauthorized: Hanya admin atau HRD',
        );
        expect(mocks.createEngine).not.toHaveBeenCalled();
    });

    it('does not load the model when there is nothing to process', async () => {
        mocks.listCandidates.mockResolvedValue({ success: true, data: listing([]) });

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.total).toBe(0);
        expect(outcome.report).toEqual(EMPTY_BACKFILL_REPORT);
        expect(mocks.createEngine).not.toHaveBeenCalled();
    });

    it('turns a model load failure into a reload hint', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 1]]),
        });
        mocks.createEngine.mockRejectedValue(new Error('CSP blocked wasm'));

        const error = await runFaceBackfill(deps, options()).catch((e) => e);

        expect(error).toBeInstanceOf(BackfillError);
        expect(error.message).toContain('Muat ulang halaman');
    });

    it('analyzes each photo (mirrored), reports progress x / y, and saves per employee', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([
                ['e1', 2],
                ['e2', 1],
            ]),
        });
        const opts = options();

        const outcome = await runFaceBackfill(deps, opts);

        expect(mocks.analyzeImage).toHaveBeenCalledTimes(3);
        expect(mocks.analyzeImage).toHaveBeenCalledWith(expect.anything(), {
            mirror: STORED_SELFIE_IS_MIRRORED,
        });
        const processedSeries = opts.onProgress.mock.calls.map(
            (c) => c[0].processed,
        );
        expect(processedSeries.slice(0, 3)).toEqual([1, 2, 3]);
        expect(opts.onProgress.mock.calls[0][0].total).toBe(3);
        expect(mocks.saveBatch).toHaveBeenCalledTimes(1);
        expect(mocks.saveBatch.mock.calls[0][0]).toEqual([
            { employeeId: 'e1', photoUrl: url('e1', 0), embedding: [1, 0], quality: 0.95 },
            { employeeId: 'e1', photoUrl: url('e1', 1), embedding: [1, 0], quality: 0.95 },
            { employeeId: 'e2', photoUrl: url('e2', 0), embedding: [1, 0], quality: 0.95 },
        ]);
        expect(outcome.report.saved).toBe(3);
        expect(outcome.processed).toBe(3);
        expect(mocks.close).toHaveBeenCalledTimes(3);
        expect(mocks.dispose).toHaveBeenCalledTimes(1);
    });

    it('sends only photos with exactly one face', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 4]]),
        });
        mocks.analyzeImage
            .mockResolvedValueOnce(READING)
            .mockResolvedValueOnce({ ...READING, faceCount: 2 })
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ ...READING, faceCount: 0 });

        const outcome = await runFaceBackfill(deps, options());

        expect(mocks.saveBatch.mock.calls[0][0]).toHaveLength(1);
        expect(outcome.report.noFace).toBe(3);
    });

    it('keeps going when a photo fails to load or analyze', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 3]]),
        });
        mocks.loadImage
            .mockRejectedValueOnce(new Error('403'))
            .mockResolvedValue({ close: mocks.close });
        mocks.analyzeImage
            .mockRejectedValueOnce(new Error('ort crash'))
            .mockResolvedValue(READING);

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.report.failedPhotos).toBe(2);
        expect(mocks.saveBatch.mock.calls[0][0]).toHaveLength(1);
        expect(outcome.processed).toBe(3);
        // bitmap dari foto yang gagal dianalisis tetap ditutup
        expect(mocks.close).toHaveBeenCalledTimes(2);
    });

    it('never splits one employee across batches and caps each batch', async () => {
        const perEmployee = 10;
        const employees = 6; // 60 foto > batas 50
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing(
                Array.from({ length: employees }, (_, i) => [`e${i}`, perEmployee] as [string, number]),
            ),
        });

        await runFaceBackfill(deps, options());

        const batches = mocks.saveBatch.mock.calls.map((c) => c[0] as Array<{ employeeId: string }>);
        expect(batches.length).toBeGreaterThan(1);
        for (const batch of batches) {
            expect(batch.length).toBeLessThanOrEqual(FACE_BACKFILL_MAX_BATCH_ITEMS);
        }
        const owners = batches.map((b) => new Set(b.map((i) => i.employeeId)));
        const all = owners.flatMap((s) => [...s]);
        expect(new Set(all).size).toBe(all.length); // tiap karyawan hanya di satu batch
        expect(batches.flat()).toHaveLength(employees * perEmployee);
    });

    it('records a failed save, shows its message, and continues with the next batch', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing(
                Array.from({ length: 6 }, (_, i) => [`e${i}`, 10] as [string, number]),
            ),
        });
        mocks.saveBatch
            .mockResolvedValueOnce({ success: false, error: 'Gagal menyimpan data wajah. Coba lagi.' })
            .mockImplementation(async (items: unknown[]) => ({
                success: true,
                data: { ...SUMMARY, saved: items.length },
            }));

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.report.saveFailed).toBe(50);
        expect(outcome.report.saved).toBe(10);
        expect(outcome.saveError).toBe('Gagal menyimpan data wajah. Coba lagi.');
    });

    it('counts a thrown save as failed without aborting', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 2]]),
        });
        mocks.saveBatch.mockRejectedValue(new Error('network'));

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.report.saveFailed).toBe(2);
        expect(outcome.saveError).toBe('Gagal menghubungi server');
    });

    it('adds the server summary counters to the report', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 1]]),
        });
        mocks.saveBatch.mockResolvedValue({
            success: true,
            data: { saved: 0, alreadySaved: 1, rejectedInconsistent: 2, rejectedInvalid: 3 },
        });

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.report).toMatchObject({
            alreadySaved: 1,
            rejectedInconsistent: 2,
            rejectedInvalid: 3,
        });
    });

    it('stops between employees when cancelled, flushes what it has, and disposes the engine', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([
                ['e1', 1],
                ['e2', 1],
            ]),
        });
        let cancelled = false;
        mocks.analyzeImage.mockImplementation(async () => {
            cancelled = true;
            return READING;
        });

        const outcome = await runFaceBackfill(deps, options(() => cancelled));

        expect(mocks.analyzeImage).toHaveBeenCalledTimes(1);
        expect(mocks.saveBatch.mock.calls[0][0]).toHaveLength(1);
        expect(outcome.isCancelled).toBe(true);
        expect(mocks.dispose).toHaveBeenCalledTimes(1);
    });

    it('passes through the partial flag from the server listing', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 1]], { isPartial: true }),
        });

        const outcome = await runFaceBackfill(deps, options());

        expect(outcome.isPartial).toBe(true);
    });

    it('ignores a failing dispose', async () => {
        mocks.listCandidates.mockResolvedValue({
            success: true,
            data: listing([['e1', 1]]),
        });
        mocks.dispose.mockRejectedValue(new Error('release failed'));

        await expect(runFaceBackfill(deps, options())).resolves.toBeDefined();
    });
});
