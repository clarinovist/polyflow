import { describe, expect, it } from 'vitest';
import { FACE_DOMINANT_MAX_SECOND_AREA_RATIO } from '../constants';
import { isDominantFace } from '../dominance';

describe('isDominantFace', () => {
    it('accepts a single face', () => {
        expect(isDominantFace({ faceCount: 1, secondFaceAreaRatio: 0 })).toBe(true);
    });

    it('accepts a large face with a small face behind it, inclusive at the limit', () => {
        expect(
            isDominantFace({
                faceCount: 2,
                secondFaceAreaRatio: FACE_DOMINANT_MAX_SECOND_AREA_RATIO,
            }),
        ).toBe(true);
    });

    it('rejects two faces of similar size', () => {
        expect(
            isDominantFace({
                faceCount: 2,
                secondFaceAreaRatio: FACE_DOMINANT_MAX_SECOND_AREA_RATIO + 0.01,
            }),
        ).toBe(false);
    });
});
