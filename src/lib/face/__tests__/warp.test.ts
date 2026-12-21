import { describe, expect, it } from 'vitest';
import type { Affine2x3 } from '../align';
import { warpAffineRgba, type RgbaImage } from '../warp';

const identity: Affine2x3 = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

/** Gambar size x size: R = x*10, G = y*10, B = 100, A = 255. */
function gradient(size: number): RgbaImage {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
            const i = (y * size + x) * 4;
            data[i] = x * 10;
            data[i + 1] = y * 10;
            data[i + 2] = 100;
            data[i + 3] = 255;
        }
    }
    return { data, width: size, height: size };
}

const pixel = (out: Uint8ClampedArray, size: number, x: number, y: number) =>
    Array.from(out.slice((y * size + x) * 4, (y * size + x) * 4 + 4));

describe('warpAffineRgba', () => {
    it('returns the same pixels for the identity transform', () => {
        const source = gradient(8);

        const out = warpAffineRgba(source, identity, 8);

        expect(Array.from(out)).toEqual(Array.from(source.data));
    });

    it('moves pixels by an integer translation and fills the exposed edge with black', () => {
        const source = gradient(8);
        const shifted: Affine2x3 = { ...identity, m02: 3 };

        const out = warpAffineRgba(source, shifted, 8);

        expect(pixel(out, 8, 5, 2)).toEqual([20, 20, 100, 255]);
        expect(pixel(out, 8, 3, 2)).toEqual([0, 20, 100, 255]);
        expect(pixel(out, 8, 0, 2)).toEqual([0, 0, 0, 255]);
        expect(pixel(out, 8, 2, 2)).toEqual([0, 0, 0, 255]);
    });

    it('samples every second source pixel for a 2x downscale (no averaging, like OpenCV)', () => {
        const source = gradient(8);
        const half: Affine2x3 = { ...identity, m00: 0.5, m11: 0.5 };

        const out = warpAffineRgba(source, half, 4);

        expect(pixel(out, 4, 1, 1)).toEqual([20, 20, 100, 255]);
        expect(pixel(out, 4, 3, 2)).toEqual([60, 40, 100, 255]);
    });

    it('interpolates bilinearly at a half-pixel offset and blends the border with black', () => {
        const source = gradient(8);
        const halfShift: Affine2x3 = { ...identity, m02: 0.5 };

        const out = warpAffineRgba(source, halfShift, 8);

        // dst(x) = src(x - 0.5): rata-rata src(x-1) dan src(x).
        expect(pixel(out, 8, 3, 0)).toEqual([25, 0, 100, 255]);
        // x = 0: tetangga kiri di luar gambar = hitam, jadi (0 + 0) / 2 dan (100 + 0) / 2.
        expect(pixel(out, 8, 0, 0)).toEqual([0, 0, 50, 255]);
    });

    it('returns black for pixels that map outside the source', () => {
        const source = gradient(4);
        const far: Affine2x3 = { ...identity, m02: 100 };

        const out = warpAffineRgba(source, far, 4);

        expect(Array.from(out.filter((_, i) => i % 4 !== 3))).toEqual(
            new Array(4 * 4 * 3).fill(0),
        );
        expect(out[3]).toBe(255);
    });

    it('applies rotation by 90 degrees the way OpenCV does', () => {
        const source = gradient(4);
        // (x, y) -> (3 - y, x): searah jarum jam pada gambar 4x4.
        const rotate: Affine2x3 = { m00: 0, m01: -1, m02: 3, m10: 1, m11: 0, m12: 0 };

        const out = warpAffineRgba(source, rotate, 4);

        // dst(3 - y, x) = src(x, y) -> dst(3, 0) = src(0, 0); dst(0, 1) = src(1, 3).
        expect(pixel(out, 4, 3, 0)).toEqual([0, 0, 100, 255]);
        expect(pixel(out, 4, 0, 1)).toEqual([10, 30, 100, 255]);
    });

    it('throws when the matrix cannot be inverted', () => {
        const singular: Affine2x3 = { m00: 0, m01: 0, m02: 0, m10: 0, m11: 0, m12: 0 };

        expect(() => warpAffineRgba(gradient(4), singular, 4)).toThrow(
            RangeError,
        );
    });
});
