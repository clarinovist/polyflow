import { describe, it, expect } from 'vitest';
import {
    applyAffine,
    similarityTransformToTemplate,
    toCanvasTransform,
} from '../align';
import { SFACE_ALIGN_TEMPLATE } from '../constants';
import type { Point } from '../yunet';

const template = SFACE_ALIGN_TEMPLATE as readonly Point[];

/** Titik sumber = template yang diputar, diskalakan lalu digeser. */
function transformTemplate(
    degrees: number,
    scale: number,
    shift: Point,
): Point[] {
    const radians = (degrees * Math.PI) / 180;
    const cos = Math.cos(radians) * scale;
    const sin = Math.sin(radians) * scale;
    return template.map(([x, y]): Point => [
        cos * x - sin * y + shift[0],
        sin * x + cos * y + shift[1],
    ]);
}

describe('similarityTransformToTemplate', () => {
    it('is the identity when the source points are already the template', () => {
        const m = similarityTransformToTemplate(template);
        // dst_mean OpenCV dibulatkan 4 desimal, jadi identitas sampai ~1e-3.
        expect(m.m00).toBeCloseTo(1, 4);
        expect(m.m11).toBeCloseTo(1, 4);
        expect(m.m01).toBeCloseTo(0, 4);
        expect(m.m10).toBeCloseTo(0, 4);
        expect(m.m02).toBeCloseTo(0, 3);
        expect(m.m12).toBeCloseTo(0, 3);
    });

    it('maps rotated, scaled and shifted landmarks back onto the template', () => {
        const source = transformTemplate(23, 2.5, [310, 140]);
        const m = similarityTransformToTemplate(source);
        source.forEach((point, i) => {
            const [x, y] = applyAffine(m, point);
            expect(x).toBeCloseTo(template[i][0], 2);
            expect(y).toBeCloseTo(template[i][1], 2);
        });
    });

    it('never produces a reflection', () => {
        const m = similarityTransformToTemplate(
            transformTemplate(-40, 0.7, [-20, 15]),
        );
        expect(m.m00 * m.m11 - m.m01 * m.m10).toBeGreaterThan(0);
        expect(m.m00).toBeCloseTo(m.m11, 10);
        expect(m.m01).toBeCloseTo(-m.m10, 10);
    });

    it('rejects a wrong landmark count and coincident landmarks', () => {
        expect(() => similarityTransformToTemplate(template.slice(0, 4))).toThrow(
            RangeError,
        );
        expect(() =>
            similarityTransformToTemplate(template.map((): Point => [5, 5])),
        ).toThrow(RangeError);
    });
});

describe('toCanvasTransform', () => {
    it('returns setTransform(a,b,c,d,e,f) so canvas lands the landmarks on the template', () => {
        const source = transformTemplate(15, 3, [200, 90]);
        const matrix = similarityTransformToTemplate(source);
        const [a, b, c, d, e, f] = toCanvasTransform(matrix);
        source.forEach((point, i) => {
            // Titik OpenCV (pusat piksel = bilangan bulat) -> koordinat kanvas (+0.5).
            const cx = point[0] + 0.5;
            const cy = point[1] + 0.5;
            const x = a * cx + c * cy + e - 0.5;
            const y = b * cx + d * cy + f - 0.5;
            expect(x).toBeCloseTo(template[i][0], 2);
            expect(y).toBeCloseTo(template[i][1], 2);
        });
    });

    it('keeps b and c in the order canvas expects (not transposed)', () => {
        const [a, b, c, d] = toCanvasTransform({
            m00: 1,
            m01: 2,
            m02: 0,
            m10: 3,
            m11: 4,
            m12: 0,
        });
        expect([a, b, c, d]).toEqual([1, 3, 2, 4]);
    });
});
