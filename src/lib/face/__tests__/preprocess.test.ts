import { describe, it, expect } from 'vitest';
import { detectionScale, rgbaToPlanar } from '../preprocess';

// 2 piksel: (R,G,B,A) = (10,20,30,255) dan (40,50,60,255)
const RGBA = Uint8ClampedArray.from([10, 20, 30, 255, 40, 50, 60, 255]);

describe('rgbaToPlanar', () => {
    it('lays out RGB planes (SFace) with raw 0..255 values', () => {
        expect(Array.from(rgbaToPlanar(RGBA, 2, 1, 'rgb'))).toEqual([
            10, 40, 20, 50, 30, 60,
        ]);
    });

    it('lays out BGR planes (YuNet) with raw 0..255 values', () => {
        expect(Array.from(rgbaToPlanar(RGBA, 2, 1, 'bgr'))).toEqual([
            30, 60, 20, 50, 10, 40,
        ]);
    });

    it('returns a float32 tensor of 3 * width * height', () => {
        const out = rgbaToPlanar(RGBA, 2, 1, 'rgb');
        expect(out).toBeInstanceOf(Float32Array);
        expect(out).toHaveLength(6);
    });
});

describe('detectionScale', () => {
    it('shrinks so the longest side fits maxSide', () => {
        expect(detectionScale(720, 540, 360)).toBeCloseTo(0.5);
        expect(detectionScale(540, 720, 360)).toBeCloseTo(0.5);
    });

    it('never enlarges small frames', () => {
        expect(detectionScale(200, 100, 320)).toBe(1);
    });
});
