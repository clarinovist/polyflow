import { describe, expect, it, vi } from 'vitest';
import type { BackfillChunkResult } from '@/lib/face/backfill-types';
import {
    BackfillError,
    EMPTY_BACKFILL_REPORT,
    runFaceBackfill,
    type BackfillDeps,
} from '../faceReferenceBackfillRunner';

const report = (patch: Partial<typeof EMPTY_BACKFILL_REPORT> = {}) => ({
    ...EMPTY_BACKFILL_REPORT,
    ...patch,
});

const chunk = (patch: Partial<BackfillChunkResult> = {}): BackfillChunkResult => ({
    report: report(),
    processedPhotos: 0,
    remainingPhotos: 0,
    nextCursor: null,
    isDone: true,
    isPartial: false,
    ...patch,
});

const cursor = (id: string) => ({ employeeName: `Nama ${id}`, employeeId: id });

const options = (isCancelled = () => false) => ({
    onProgress: vi.fn(),
    isCancelled,
});

describe('runFaceBackfill', () => {
    it('calls the server until it reports done, passing the cursor along', async () => {
        const runChunk = vi
            .fn<BackfillDeps['runChunk']>()
            .mockResolvedValueOnce({
                success: true,
                data: chunk({
                    processedPhotos: 20,
                    remainingPhotos: 25,
                    nextCursor: cursor('e2'),
                    isDone: false,
                    report: report({ saved: 15, noFace: 5 }),
                }),
            })
            .mockResolvedValueOnce({
                success: true,
                data: chunk({
                    processedPhotos: 25,
                    report: report({ saved: 20, rejectedInconsistent: 5 }),
                }),
            });

        const outcome = await runFaceBackfill({ runChunk }, options());

        expect(runChunk.mock.calls.map((c) => c[0])).toEqual([null, cursor('e2')]);
        expect(outcome).toMatchObject({
            processed: 45,
            total: 45,
            isPartial: false,
            error: null,
            isCancelled: false,
        });
        expect(outcome.report).toEqual(
            report({ saved: 35, noFace: 5, rejectedInconsistent: 5 }),
        );
    });

    it('reports progress after every step with the total seen so far', async () => {
        const onProgress = vi.fn();
        const runChunk = vi
            .fn<BackfillDeps['runChunk']>()
            .mockResolvedValueOnce({
                success: true,
                data: chunk({
                    processedPhotos: 10,
                    remainingPhotos: 30,
                    nextCursor: cursor('e1'),
                    isDone: false,
                }),
            })
            .mockResolvedValueOnce({
                success: true,
                data: chunk({ processedPhotos: 30 }),
            });

        await runFaceBackfill({ runChunk }, { onProgress, isCancelled: () => false });

        expect(onProgress.mock.calls.map(([p]) => [p.processed, p.total])).toEqual([
            [10, 40],
            [40, 40],
        ]);
    });

    it('stops after a run where every photo has no face (cursor always advances)', async () => {
        let calls = 0;
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => {
            calls += 1;
            return {
                success: true,
                data: chunk({
                    processedPhotos: 10,
                    remainingPhotos: calls < 5 ? 10 : 0,
                    nextCursor: calls < 5 ? cursor(`e${calls}`) : null,
                    isDone: calls >= 5,
                    report: report({ noFace: 10 }),
                }),
            };
        });

        const outcome = await runFaceBackfill({ runChunk }, options());

        expect(calls).toBe(5);
        expect(outcome.report.noFace).toBe(50);
    });

    it('stops when the server gives no cursor even if it does not say done', async () => {
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => ({
            success: true,
            data: chunk({ isDone: false, nextCursor: null, processedPhotos: 1 }),
        }));

        await runFaceBackfill({ runChunk }, options());

        expect(runChunk).toHaveBeenCalledTimes(1);
    });

    it('keeps the partial flag from the last step', async () => {
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => ({
            success: true,
            data: chunk({ isPartial: true }),
        }));

        const outcome = await runFaceBackfill({ runChunk }, options());

        expect(outcome.isPartial).toBe(true);
    });

    it('reports an empty run when there is nothing to process', async () => {
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => ({
            success: true,
            data: chunk(),
        }));

        const outcome = await runFaceBackfill({ runChunk }, options());

        expect(outcome).toMatchObject({ processed: 0, total: 0, error: null });
    });

    it('throws a BackfillError when the first step is refused', async () => {
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => ({
            success: false,
            error: 'Unauthorized: Hanya admin atau HRD',
        }));

        await expect(runFaceBackfill({ runChunk }, options())).rejects.toThrow(
            new BackfillError('Unauthorized: Hanya admin atau HRD'),
        );
    });

    it('turns a network failure on the first step into a BackfillError', async () => {
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => {
            throw new Error('fetch failed');
        });

        await expect(runFaceBackfill({ runChunk }, options())).rejects.toThrow(
            'Gagal menghubungi server',
        );
    });

    it('stops on a later failure and keeps what was already saved', async () => {
        const runChunk = vi
            .fn<BackfillDeps['runChunk']>()
            .mockResolvedValueOnce({
                success: true,
                data: chunk({
                    processedPhotos: 20,
                    remainingPhotos: 20,
                    nextCursor: cursor('e3'),
                    isDone: false,
                    report: report({ saved: 18 }),
                }),
            })
            .mockResolvedValueOnce({
                success: false,
                error: 'Gagal menyimpan data wajah. Coba lagi.',
            });

        const outcome = await runFaceBackfill({ runChunk }, options());

        expect(runChunk).toHaveBeenCalledTimes(2);
        expect(outcome.error).toBe('Gagal menyimpan data wajah. Coba lagi.');
        expect(outcome.report.saved).toBe(18);
        expect(outcome.processed).toBe(20);
    });

    it('stops between steps when cancelled and says so', async () => {
        let cancelled = false;
        const runChunk = vi.fn<BackfillDeps['runChunk']>(async () => {
            cancelled = true;
            return {
                success: true,
                data: chunk({
                    processedPhotos: 5,
                    remainingPhotos: 5,
                    nextCursor: cursor('e1'),
                    isDone: false,
                }),
            };
        });

        const outcome = await runFaceBackfill({ runChunk }, options(() => cancelled));

        expect(runChunk).toHaveBeenCalledTimes(1);
        expect(outcome.isCancelled).toBe(true);
        expect(outcome.processed).toBe(5);
    });
});
