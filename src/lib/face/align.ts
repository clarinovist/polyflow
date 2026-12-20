import { SFACE_ALIGN_TEMPLATE, SFACE_ALIGN_TEMPLATE_MEAN } from './constants';
import type { Point } from './yunet';

/** Matriks affine 2x3 [[m00,m01,m02],[m10,m11,m12]]: x' = m00*x + m01*y + m02. */
export interface Affine2x3 {
    m00: number;
    m01: number;
    m02: number;
    m10: number;
    m11: number;
    m12: number;
}

/** Argumen CanvasRenderingContext2D.setTransform(a, b, c, d, e, f). */
export type CanvasTransform = readonly [
    number,
    number,
    number,
    number,
    number,
    number,
];

const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Transformasi similarity (rotasi + skala seragam + translasi, tanpa refleksi)
 * kuadrat-terkecil dari 5 landmark sumber ke template SFace 112x112.
 *
 * Hasilnya sama dengan Umeyama berbasis SVD di opencv
 * FaceRecognizerSFImpl::getSimilarityTransformMatrix (face_recognize.cpp);
 * untuk 2D solusinya berbentuk tertutup (bilangan kompleks z = a + bi), jadi
 * tanpa SVD. Rata-rata tujuan memakai konstanta `dst_mean` OpenCV.
 */
export function similarityTransformToTemplate(
    src: readonly Point[],
): Affine2x3 {
    if (src.length !== SFACE_ALIGN_TEMPLATE.length) {
        throw new RangeError('Alignment membutuhkan tepat 5 landmark');
    }
    const srcMeanX = mean(src.map((p) => p[0]));
    const srcMeanY = mean(src.map((p) => p[1]));
    const [dstMeanX, dstMeanY] = SFACE_ALIGN_TEMPLATE_MEAN;

    let dot = 0;
    let cross = 0;
    let variance = 0;
    src.forEach((point, i) => {
        const sx = point[0] - srcMeanX;
        const sy = point[1] - srcMeanY;
        const dx = SFACE_ALIGN_TEMPLATE[i][0] - dstMeanX;
        const dy = SFACE_ALIGN_TEMPLATE[i][1] - dstMeanY;
        dot += sx * dx + sy * dy;
        cross += sx * dy - sy * dx;
        variance += sx * sx + sy * sy;
    });
    if (variance === 0) {
        throw new RangeError('Landmark wajah tidak boleh berimpit');
    }
    const a = dot / variance;
    const b = cross / variance;
    return {
        m00: a,
        m01: -b,
        m02: dstMeanX - (a * srcMeanX - b * srcMeanY),
        m10: b,
        m11: a,
        m12: dstMeanY - (b * srcMeanX + a * srcMeanY),
    };
}

export function applyAffine(matrix: Affine2x3, point: Point): Point {
    return [
        matrix.m00 * point[0] + matrix.m01 * point[1] + matrix.m02,
        matrix.m10 * point[0] + matrix.m11 * point[1] + matrix.m12,
    ];
}

/**
 * Matriks OpenCV memakai koordinat dengan pusat piksel di bilangan bulat,
 * kanvas dengan pusat piksel di +0.5. Konversi supaya hasil drawImage setara
 * warpAffine(INTER_LINEAR).
 */
export function toCanvasTransform(matrix: Affine2x3): CanvasTransform {
    const { m00, m01, m02, m10, m11, m12 } = matrix;
    return [
        m00,
        m10,
        m01,
        m11,
        m02 + 0.5 - 0.5 * (m00 + m01),
        m12 + 0.5 - 0.5 * (m10 + m11),
    ];
}
