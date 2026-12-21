import type { Affine2x3 } from './align';

/** Gambar RGBA 8-bit (urutan R,G,B,A per piksel, baris demi baris). */
export interface RgbaImage {
    data: ArrayLike<number>;
    width: number;
    height: number;
}

const CHANNELS = 4;
const OPAQUE = 255;

/** Kebalikan matriks affine 2x3; melempar bila singular (tidak bisa dipetakan balik). */
function invertAffine(m: Affine2x3): Affine2x3 {
    const det = m.m00 * m.m11 - m.m01 * m.m10;
    if (!Number.isFinite(det) || det === 0) {
        throw new RangeError('Matriks alignment tidak dapat dibalik');
    }
    const a = m.m11 / det;
    const b = -m.m01 / det;
    const c = -m.m10 / det;
    const d = m.m00 / det;
    return {
        m00: a,
        m01: b,
        m02: -(a * m.m02 + b * m.m12),
        m10: c,
        m11: d,
        m12: -(c * m.m02 + d * m.m12),
    };
}

/** Nilai satu kanal di (x, y); di luar gambar = 0 (BORDER_CONSTANT hitam). */
function channelAt(
    image: RgbaImage,
    x: number,
    y: number,
    channel: number,
): number {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return 0;
    return image.data[(y * image.width + x) * CHANNELS + channel];
}

function bilinearChannel(
    image: RgbaImage,
    sx: number,
    sy: number,
    channel: number,
): number {
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;
    const top =
        channelAt(image, x0, y0, channel) * (1 - fx) +
        channelAt(image, x0 + 1, y0, channel) * fx;
    const bottom =
        channelAt(image, x0, y0 + 1, channel) * (1 - fx) +
        channelAt(image, x0 + 1, y0 + 1, channel) * fx;
    return top * (1 - fy) + bottom * fy;
}

/**
 * warpAffine dengan semantik OpenCV (INTER_LINEAR, BORDER_CONSTANT hitam):
 * `matrix` memetakan koordinat sumber ke tujuan, pusat piksel di bilangan
 * bulat. Setiap piksel tujuan diambil dari sumber lewat matriks terbalik dan
 * diinterpolasi bilinear; tetangga di luar gambar dihitung hitam. Ini yang
 * dikerjakan browser lewat setTransform(toCanvasTransform(m)) + drawImage di
 * atas latar hitam. Hasil: RGBA tujuan size x size, alfa selalu 255.
 */
export function warpAffineRgba(
    source: RgbaImage,
    matrix: Affine2x3,
    size: number,
): Uint8ClampedArray {
    const inverse = invertAffine(matrix);
    const out = new Uint8ClampedArray(size * size * CHANNELS);
    for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
            const sx = inverse.m00 * x + inverse.m01 * y + inverse.m02;
            const sy = inverse.m10 * x + inverse.m11 * y + inverse.m12;
            const base = (y * size + x) * CHANNELS;
            for (let channel = 0; channel < 3; channel += 1) {
                out[base + channel] = Math.round(
                    bilinearChannel(source, sx, sy, channel),
                );
            }
            out[base + 3] = OPAQUE;
        }
    }
    return out;
}
