import { describe, expect, it, vi } from 'vitest';
import { SFACE_ALIGN_TEMPLATE, SFACE_ALIGN_TEMPLATE_MEAN } from '../../constants';
import type { YuNetOutputs } from '../../yunet';
import {
    buildDetectionFrame,
    mirrorRgbaHorizontally,
    readFaceFromRgba,
    type FaceModelRunner,
    type ServerRgbaImage,
} from '../pipeline';

const GRID_CELLS = [6400, 1600, 400];
const STRIDES = [8, 16, 32];

function emptyOutputs(): YuNetOutputs {
    return {
        cls: GRID_CELLS.map((n) => new Float32Array(n)),
        obj: GRID_CELLS.map((n) => new Float32Array(n)),
        bbox: GRID_CELLS.map((n) => new Float32Array(n * 4)),
        kps: GRID_CELLS.map((n) => new Float32Array(n * 10)),
    };
}

interface FaceSpec {
    level: number;
    /** Pusat wajah di koordinat frame deteksi (640x640). */
    centerX: number;
    centerY: number;
    /** Lebar/tinggi kotak dalam piksel frame deteksi. */
    size: number;
    /** Faktor skala landmark relatif terhadap template 112x112. */
    landmarkScale: number;
}

/** Tulis satu wajah ke keluaran mentah; landmark mengikuti bentuk template SFace. */
function withFace(outputs: YuNetOutputs, spec: FaceSpec): YuNetOutputs {
    const stride = STRIDES[spec.level];
    const cols = 640 / stride;
    const col = Math.floor(spec.centerX / stride);
    const row = Math.floor(spec.centerY / stride);
    const index = row * cols + col;
    (outputs.cls[spec.level] as Float32Array)[index] = 1;
    (outputs.obj[spec.level] as Float32Array)[index] = 1;
    const bbox = outputs.bbox[spec.level] as Float32Array;
    bbox.set(
        [
            spec.centerX / stride - col,
            spec.centerY / stride - row,
            Math.log(spec.size / stride),
            Math.log(spec.size / stride),
        ],
        index * 4,
    );
    const kps = outputs.kps[spec.level] as Float32Array;
    SFACE_ALIGN_TEMPLATE.forEach(([tx, ty], n) => {
        const lx =
            spec.centerX +
            (tx - SFACE_ALIGN_TEMPLATE_MEAN[0]) * spec.landmarkScale;
        const ly =
            spec.centerY +
            (ty - SFACE_ALIGN_TEMPLATE_MEAN[1]) * spec.landmarkScale;
        kps.set([lx / stride - col, ly / stride - row], index * 10 + 2 * n);
    });
    return outputs;
}

/** Gambar RGBA dengan warna ditentukan fungsi (x, y) -> [r, g, b]. */
function paint(
    width: number,
    height: number,
    color: (x: number, y: number) => readonly [number, number, number],
): ServerRgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const [r, g, b] = color(x, y);
            data.set([r, g, b, 255], (y * width + x) * 4);
        }
    }
    return { data, width, height };
}

function fakeRunner(outputs: YuNetOutputs, embedding: number[] = [3, 4]) {
    const detect = vi.fn(async (_input: Float32Array) => outputs);
    const embed = vi.fn(async (_input: Float32Array) => embedding);
    const runner: FaceModelRunner = { detect, embed };
    return { runner, detect, embed };
}

const PLANE = 640 * 640;

describe('buildDetectionFrame', () => {
    it('shrinks the longest side to 320 and pads the rest with black', async () => {
        const image = paint(640, 480, () => [200, 100, 50]);

        const { pixels, scale } = await buildDetectionFrame(image);

        expect(scale).toBe(0.5);
        const at = (x: number, y: number) =>
            Array.from(pixels.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 4));
        expect(at(0, 0)).toEqual([200, 100, 50, 255]);
        expect(at(319, 239)).toEqual([200, 100, 50, 255]);
        expect(at(320, 0)).toEqual([0, 0, 0, 0]);
        expect(at(0, 240)).toEqual([0, 0, 0, 0]);
    });

    it('keeps a small frame at scale 1 without resizing', async () => {
        const image = paint(200, 100, () => [10, 20, 30]);

        const { pixels, scale } = await buildDetectionFrame(image);

        expect(scale).toBe(1);
        expect(Array.from(pixels.slice(0, 4))).toEqual([10, 20, 30, 255]);
        expect(Array.from(pixels.slice(200 * 4, 200 * 4 + 4))).toEqual([0, 0, 0, 0]);
    });
});

describe('readFaceFromRgba', () => {
    const face: FaceSpec = {
        level: 1,
        centerX: 200,
        centerY: 150,
        size: 96,
        landmarkScale: 1.135,
    };

    it('returns null and skips SFace when no face is detected', async () => {
        const { runner, embed } = fakeRunner(emptyOutputs());

        const reading = await readFaceFromRgba(
            runner,
            paint(640, 480, () => [0, 0, 0]),
        );

        expect(reading).toBeNull();
        expect(embed).not.toHaveBeenCalled();
    });

    it('feeds YuNet a BGR planar 640x640 tensor', async () => {
        const { runner, detect } = fakeRunner(emptyOutputs());

        await readFaceFromRgba(runner, paint(640, 480, () => [200, 100, 50]));

        const input = detect.mock.calls[0][0];
        expect(input).toHaveLength(3 * PLANE);
        expect([input[0], input[PLANE], input[2 * PLANE]]).toEqual([50, 100, 200]);
        // Padding hitam di kanan frame yang diperkecil.
        expect(input[400]).toBe(0);
    });

    it('returns a normalised embedding with detection score and face count', async () => {
        const outputs = withFace(emptyOutputs(), face);
        const { runner } = fakeRunner(outputs, [3, 4]);

        const reading = await readFaceFromRgba(
            runner,
            paint(640, 480, () => [10, 20, 30]),
        );

        expect(reading?.embedding).toEqual([0.6, 0.8]);
        expect(reading?.quality).toBeCloseTo(1);
        expect(reading?.faceCount).toBe(1);
        expect(reading?.secondFaceAreaRatio).toBe(0);
    });

    it('maps landmarks back to full resolution before aligning', async () => {
        // Kiri (x < 320) merah, kanan biru. Wajah di x=200 pada frame deteksi
        // (skala 0.5) berarti x=400 di resolusi penuh = zona biru. Bila landmark
        // tidak dibagi skala, pusat crop jatuh di zona merah.
        const image = paint(640, 480, (x) =>
            x < 320 ? [255, 0, 0] : [0, 0, 255],
        );
        const { runner, embed } = fakeRunner(withFace(emptyOutputs(), face));

        await readFaceFromRgba(runner, image);

        const aligned = embed.mock.calls[0][0];
        const plane = 112 * 112;
        expect(aligned).toHaveLength(3 * plane);
        const redAt = (x: number, y: number) => aligned[y * 112 + x];
        const blueAt = (x: number, y: number) => aligned[2 * plane + y * 112 + x];
        expect(blueAt(60, 56)).toBe(255);
        expect(redAt(60, 56)).toBe(0);
        expect(redAt(5, 56)).toBe(255);
    });

    it('reports the second face area ratio when two faces are present', async () => {
        const outputs = withFace(
            withFace(emptyOutputs(), face),
            { level: 2, centerX: 500, centerY: 400, size: 48, landmarkScale: 0.6 },
        );
        const { runner } = fakeRunner(outputs);

        const reading = await readFaceFromRgba(
            runner,
            paint(640, 480, () => [10, 20, 30]),
        );

        expect(reading?.faceCount).toBe(2);
        expect(reading?.secondFaceAreaRatio).toBeCloseTo(0.25);
    });

    it('returns null when SFace gives no output', async () => {
        const runner: FaceModelRunner = {
            detect: async () => withFace(emptyOutputs(), face),
            embed: async () => null,
        };

        const reading = await readFaceFromRgba(
            runner,
            paint(640, 480, () => [1, 2, 3]),
        );

        expect(reading).toBeNull();
    });

    it('returns null when the embedding has zero norm', async () => {
        const { runner } = fakeRunner(withFace(emptyOutputs(), face), [0, 0]);

        const reading = await readFaceFromRgba(
            runner,
            paint(640, 480, () => [1, 2, 3]),
        );

        expect(reading).toBeNull();
    });
});

describe('mirrorRgbaHorizontally', () => {
    it('reverses every row and leaves the source untouched', () => {
        const image = paint(3, 2, (x, y) => [x * 10, y * 10, 5]);

        const mirrored = mirrorRgbaHorizontally(image);

        expect(Array.from(mirrored.data.slice(0, 4))).toEqual([20, 0, 5, 255]);
        expect(Array.from(mirrored.data.slice(8, 12))).toEqual([0, 0, 5, 255]);
        expect(Array.from(mirrored.data.slice(12, 16))).toEqual([20, 10, 5, 255]);
        expect(Array.from(image.data.slice(0, 4))).toEqual([0, 0, 5, 255]);
    });
});
