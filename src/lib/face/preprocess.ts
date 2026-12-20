import { FACE_DETECT_MAX_SIDE } from './constants';

export type ChannelOrder = 'bgr' | 'rgb';

/**
 * RGBA (ImageData) -> tensor float32 NCHW satu gambar, nilai mentah 0..255
 * tanpa mean/skala. YuNet memakai BGR (dnn::blobFromImage tanpa swapRB),
 * SFace memakai RGB (blobFromImage dengan swapRB=true atas citra BGR).
 */
export function rgbaToPlanar(
    rgba: ArrayLike<number>,
    width: number,
    height: number,
    order: ChannelOrder,
): Float32Array {
    const plane = width * height;
    const out = new Float32Array(plane * 3);
    const [first, second, third] = order === 'rgb' ? [0, 1, 2] : [2, 1, 0];
    for (let i = 0; i < plane; i += 1) {
        out[i] = rgba[i * 4 + first];
        out[plane + i] = rgba[i * 4 + second];
        out[2 * plane + i] = rgba[i * 4 + third];
    }
    return out;
}

/** Skala memperkecil frame agar sisi terpanjang <= maxSide (tidak pernah memperbesar). */
export function detectionScale(
    sourceWidth: number,
    sourceHeight: number,
    maxSide: number = FACE_DETECT_MAX_SIDE,
): number {
    const longest = Math.max(sourceWidth, sourceHeight);
    return longest <= maxSide ? 1 : maxSide / longest;
}
