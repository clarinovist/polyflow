import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { createServerFaceEngine } from '../engine';
import type { FaceModelRunner } from '../pipeline';
import type { YuNetOutputs } from '../../yunet';

const NO_FACE_OUTPUTS: YuNetOutputs = {
    cls: [6400, 1600, 400].map((n) => new Float32Array(n)),
    obj: [6400, 1600, 400].map((n) => new Float32Array(n)),
    bbox: [6400, 1600, 400].map((n) => new Float32Array(n * 4)),
    kps: [6400, 1600, 400].map((n) => new Float32Array(n * 10)),
};

const tinyPng = () =>
    sharp({
        create: { width: 8, height: 8, channels: 3, background: '#808080' },
    })
        .png()
        .toBuffer();

function runnerWith(detect: FaceModelRunner['detect']): FaceModelRunner {
    return { detect, embed: async () => null };
}

describe('createServerFaceEngine', () => {
    it('loads the models once for several analyses', async () => {
        const createRunner = vi.fn(async () =>
            runnerWith(async () => NO_FACE_OUTPUTS),
        );
        const engine = createServerFaceEngine({ createRunner });
        const png = await tinyPng();

        await Promise.all([
            engine.analyzeImageBuffer(png),
            engine.analyzeImageBuffer(png),
            engine.analyzeImageBuffer(png),
        ]);

        expect(createRunner).toHaveBeenCalledTimes(1);
    });

    it('returns null for an image without a face', async () => {
        const engine = createServerFaceEngine({
            createRunner: async () => runnerWith(async () => NO_FACE_OUTPUTS),
        });

        const reading = await engine.analyzeImageBuffer(await tinyPng());

        expect(reading).toBeNull();
    });

    it('retries loading after a failed load instead of caching the failure', async () => {
        const createRunner = vi
            .fn<() => Promise<FaceModelRunner>>()
            .mockRejectedValueOnce(new Error('model hilang'))
            .mockResolvedValue(runnerWith(async () => NO_FACE_OUTPUTS));
        const engine = createServerFaceEngine({ createRunner });
        const png = await tinyPng();

        await expect(engine.analyzeImageBuffer(png)).rejects.toThrow('model hilang');
        await expect(engine.analyzeImageBuffer(png)).resolves.toBeNull();

        expect(createRunner).toHaveBeenCalledTimes(2);
    });

    it('runs one inference at a time', async () => {
        let active = 0;
        let maxActive = 0;
        const detect = async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;
            return NO_FACE_OUTPUTS;
        };
        const engine = createServerFaceEngine({
            createRunner: async () => runnerWith(detect),
        });
        const png = await tinyPng();

        await Promise.all(
            Array.from({ length: 5 }, () => engine.analyzeImageBuffer(png)),
        );

        expect(maxActive).toBe(1);
    });

    it('keeps serving the queue after one item fails', async () => {
        const engine = createServerFaceEngine({
            createRunner: async () => runnerWith(async () => NO_FACE_OUTPUTS),
        });

        // Siapkan PNG dulu: await di antara keduanya membuat penolakan `bad`
        // terjadi sebelum ada yang menangkapnya.
        const png = await tinyPng();

        const bad = engine.analyzeImageBuffer(Uint8Array.from([1, 2, 3]));
        const good = engine.analyzeImageBuffer(png);

        await expect(bad).rejects.toThrow();
        await expect(good).resolves.toBeNull();
    });

    it('rejects new items when the queue is full', async () => {
        const engine = createServerFaceEngine({
            createRunner: async () => runnerWith(async () => NO_FACE_OUTPUTS),
            maxPending: 1,
        });
        const png = await tinyPng();

        const first = engine.analyzeImageBuffer(png);
        const second = engine.analyzeImageBuffer(png);

        await expect(second).rejects.toThrow('Antrean analisis wajah penuh');
        await expect(first).resolves.toBeNull();
    });
});
