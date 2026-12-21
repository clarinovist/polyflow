import { describe, it, expect } from 'vitest';
import {
    decodeYuNet,
    detectFaces,
    nonMaxSuppression,
    pickLargestFace,
    readYuNetOutputs,
    secondFaceAreaRatio,
    type DetectedFace,
    type YuNetOutputs,
} from '../yunet';

const SIZE = 64; // grid: stride 8 -> 8x8, 16 -> 4x4, 32 -> 2x2
const CELLS = [64, 16, 4];
const OPTIONS = { inputWidth: SIZE, inputHeight: SIZE };

function emptyOutputs(): YuNetOutputs {
    return {
        cls: CELLS.map((n) => new Float32Array(n)),
        obj: CELLS.map((n) => new Float32Array(n)),
        bbox: CELLS.map((n) => new Float32Array(n * 4)),
        kps: CELLS.map((n) => new Float32Array(n * 10)),
    };
}

interface CellSpec {
    level: number;
    col: number;
    row: number;
    cls: number;
    obj: number;
}

function withCell(outputs: YuNetOutputs, spec: CellSpec): YuNetOutputs {
    const stride = [8, 16, 32][spec.level];
    const cols = SIZE / stride;
    const index = spec.row * cols + spec.col;
    (outputs.cls[spec.level] as Float32Array)[index] = spec.cls;
    (outputs.obj[spec.level] as Float32Array)[index] = spec.obj;
    // offset sel (0.5, 0.5), lebar/tinggi = exp(0) * stride = stride
    const bbox = outputs.bbox[spec.level] as Float32Array;
    bbox.set([0.5, 0.5, 0, 0], index * 4);
    // landmark i: offset (i * 0.1, i * 0.2) dari pojok sel
    const kps = outputs.kps[spec.level] as Float32Array;
    for (let n = 0; n < 5; n += 1) kps.set([n * 0.1, n * 0.2], index * 10 + 2 * n);
    return outputs;
}

describe('decodeYuNet', () => {
    it('returns nothing when every score is below the threshold', () => {
        expect(decodeYuNet(emptyOutputs(), OPTIONS)).toEqual([]);
    });

    it('decodes bbox, landmarks and score of one stride-8 cell', () => {
        const outputs = withCell(emptyOutputs(), {
            level: 0,
            col: 3,
            row: 2,
            cls: 0.81,
            obj: 1,
        });
        const [face] = decodeYuNet(outputs, OPTIONS);
        // cx = (3 + .5) * 8 = 28, cy = (2 + .5) * 8 = 20, w = h = 8
        expect(face.x).toBeCloseTo(24);
        expect(face.y).toBeCloseTo(16);
        expect(face.width).toBeCloseTo(8);
        expect(face.height).toBeCloseTo(8);
        expect(face.score).toBeCloseTo(0.9); // sqrt(0.81 * 1)
        // landmark n = ((n * .1) + col) * stride, ((n * .2) + row) * stride
        expect(face.landmarks[0][0]).toBeCloseTo(24);
        expect(face.landmarks[0][1]).toBeCloseTo(16);
        expect(face.landmarks[4][0]).toBeCloseTo((0.4 + 3) * 8);
        expect(face.landmarks[4][1]).toBeCloseTo((0.8 + 2) * 8);
    });

    it('uses the right stride for coarser heads', () => {
        const outputs = withCell(emptyOutputs(), {
            level: 2,
            col: 1,
            row: 1,
            cls: 1,
            obj: 1,
        });
        const [face] = decodeYuNet(outputs, OPTIONS);
        expect(face.width).toBeCloseTo(32);
        expect(face.x).toBeCloseTo((1 + 0.5) * 32 - 16);
    });

    it('clamps scores to [0,1] before the geometric mean', () => {
        const outputs = withCell(emptyOutputs(), {
            level: 1,
            col: 0,
            row: 0,
            cls: 7,
            obj: 3,
        });
        expect(decodeYuNet(outputs, OPTIONS)[0].score).toBe(1);
    });

    it('honours a custom score threshold', () => {
        const outputs = withCell(emptyOutputs(), {
            level: 0,
            col: 0,
            row: 0,
            cls: 0.25,
            obj: 1,
        });
        expect(decodeYuNet(outputs, OPTIONS)).toHaveLength(0);
        expect(
            decodeYuNet(outputs, { ...OPTIONS, scoreThreshold: 0.4 }),
        ).toHaveLength(1);
    });
});

const box = (x: number, y: number, size: number, score: number): DetectedFace => ({
    x,
    y,
    width: size,
    height: size,
    landmarks: [],
    score,
});

describe('nonMaxSuppression', () => {
    it('keeps the highest scoring box of an overlapping pair', () => {
        const kept = nonMaxSuppression([box(0, 0, 10, 0.9), box(1, 1, 10, 0.95)]);
        expect(kept.map((f) => f.score)).toEqual([0.95]);
    });

    it('keeps disjoint boxes', () => {
        const kept = nonMaxSuppression([box(0, 0, 10, 0.9), box(50, 50, 10, 0.95)]);
        expect(kept).toHaveLength(2);
    });

    it('respects topK and does not mutate the input', () => {
        const input = [box(0, 0, 5, 0.91), box(20, 0, 5, 0.99), box(40, 0, 5, 0.95)];
        const kept = nonMaxSuppression(input, 0.3, 2);
        expect(kept.map((f) => f.score)).toEqual([0.99, 0.95]);
        expect(input.map((f) => f.score)).toEqual([0.91, 0.99, 0.95]);
    });
});

describe('detectFaces / pickLargestFace', () => {
    it('decodes then suppresses duplicates from neighbouring cells', () => {
        let outputs = emptyOutputs();
        outputs = withCell(outputs, { level: 0, col: 3, row: 2, cls: 1, obj: 1 });
        outputs = withCell(outputs, { level: 0, col: 4, row: 2, cls: 1, obj: 0.95 });
        expect(decodeYuNet(outputs, OPTIONS)).toHaveLength(2);
        // 8 px box digeser 8 px => tidak overlap, keduanya tetap
        expect(detectFaces(outputs, OPTIONS)).toHaveLength(2);
    });

    it('picks the face with the largest area', () => {
        const largest = pickLargestFace([box(0, 0, 10, 0.9), box(0, 0, 30, 0.9)]);
        expect(largest?.width).toBe(30);
        expect(pickLargestFace([])).toBeNull();
    });
});

describe('secondFaceAreaRatio', () => {
    it('is 0 for no face or a single face', () => {
        expect(secondFaceAreaRatio([])).toBe(0);
        expect(secondFaceAreaRatio([box(0, 0, 30, 0.9)])).toBe(0);
    });

    it('divides the second largest area by the largest, whatever the input order', () => {
        // sisi 30 vs 15 => luas 900 vs 225 => 0.25
        const faces = [box(0, 0, 15, 0.9), box(0, 0, 30, 0.9), box(0, 0, 5, 0.9)];
        expect(secondFaceAreaRatio(faces)).toBeCloseTo(0.25, 10);
    });

    it('is 1 for two equally large faces and does not reorder the input', () => {
        const faces = [box(0, 0, 20, 0.9), box(50, 0, 20, 0.9)];
        const copy = [...faces];
        expect(secondFaceAreaRatio(faces)).toBe(1);
        expect(faces).toEqual(copy);
    });
});

describe('readYuNetOutputs', () => {
    it('groups session tensors by head and stride in stride order', () => {
        const result = Object.fromEntries(
            ['cls', 'obj', 'bbox', 'kps'].flatMap((head) =>
                [8, 16, 32].map((stride) => [
                    `${head}_${stride}`,
                    { data: new Float32Array([stride]), dims: [1] },
                ]),
            ),
        );

        const outputs = readYuNetOutputs(result);

        expect(outputs.cls.map((a) => a[0])).toEqual([8, 16, 32]);
        expect(outputs.kps.map((a) => a[0])).toEqual([8, 16, 32]);
        expect(outputs.bbox).toHaveLength(3);
        expect(outputs.obj).toHaveLength(3);
    });

    it('throws when a head is missing from the session result', () => {
        expect(() => readYuNetOutputs({})).toThrow();
    });
});
