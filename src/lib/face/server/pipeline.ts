/**
 * Alur piksel mesin wajah server (sama dengan mesin browser): RGBA resolusi
 * penuh -> deteksi YuNet pada frame diperkecil -> landmark -> alignment
 * 112x112 -> SFace -> embedding L2-normal.
 *
 * Inferensi ORT disembunyikan di balik FaceModelRunner supaya alur ini bisa
 * diuji dengan runner palsu.
 */
import sharp from 'sharp';
import {
    FACE_ALIGN_SIZE,
    FACE_DETECT_MAX_SIDE,
    YUNET_INPUT_SIZE,
} from '../constants';
import { similarityTransformToTemplate } from '../align';
import type { FaceReading } from '../browser/face-engine';
import { l2Normalize } from '../embedding';
import { detectionScale, rgbaToPlanar } from '../preprocess';
import {
    detectFaces,
    pickLargestFace,
    secondFaceAreaRatio,
    type Point,
    type YuNetOutputs,
} from '../yunet';
import { warpAffineRgba, type RgbaImage } from '../warp';

const RGBA_CHANNELS = 4;

/** Gambar RGBA dengan buffer bertipe (siap diteruskan ke sharp). */
export interface ServerRgbaImage extends RgbaImage {
    data: Uint8Array | Uint8ClampedArray;
}

export interface FaceModelRunner {
    /** Masukan [1,3,640,640] BGR 0..255; keluaran mentah YuNet per stride. */
    detect(input: Float32Array): Promise<YuNetOutputs>;
    /** Masukan [1,3,112,112] RGB 0..255; vektor "fc1" SFace, null bila tidak ada. */
    embed(input: Float32Array): Promise<ArrayLike<number> | null>;
}

/** Balik horizontal (frame live tidak dicerminkan, selfie tersimpan ya). */
export function mirrorRgbaHorizontally(
    image: ServerRgbaImage,
): ServerRgbaImage {
    const { width, height, data } = image;
    const out = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const from = (y * width + x) * RGBA_CHANNELS;
            const to = (y * width + (width - 1 - x)) * RGBA_CHANNELS;
            for (let c = 0; c < RGBA_CHANNELS; c += 1) {
                out[to + c] = data[from + c];
            }
        }
    }
    return { data: out, width, height };
}

interface DetectionFrame {
    /** RGBA YUNET_INPUT_SIZE x YUNET_INPUT_SIZE, frame di pojok kiri-atas, sisanya hitam. */
    pixels: Uint8ClampedArray;
    scale: number;
}

async function shrinkRgba(
    image: ServerRgbaImage,
    width: number,
    height: number,
): Promise<Uint8Array> {
    const { data } = image;
    const source = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    return sharp(source, {
        raw: { width: image.width, height: image.height, channels: 4 },
    })
        .resize(width, height, { fit: 'fill', kernel: 'linear' })
        .raw()
        .toBuffer();
}

/** Perkecil frame (bilinear) ke sisi maks FACE_DETECT_MAX_SIDE lalu padding hitam. */
export async function buildDetectionFrame(
    image: ServerRgbaImage,
): Promise<DetectionFrame> {
    const scale = detectionScale(
        image.width,
        image.height,
        FACE_DETECT_MAX_SIDE,
    );
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const small =
        scale === 1 ? image.data : await shrinkRgba(image, width, height);
    const pixels = new Uint8ClampedArray(
        YUNET_INPUT_SIZE * YUNET_INPUT_SIZE * RGBA_CHANNELS,
    );
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const from = (y * width + x) * RGBA_CHANNELS;
            const to = (y * YUNET_INPUT_SIZE + x) * RGBA_CHANNELS;
            for (let c = 0; c < RGBA_CHANNELS; c += 1) {
                pixels[to + c] = small[from + c];
            }
        }
    }
    return { pixels, scale };
}

async function detectLargestFace(
    runner: FaceModelRunner,
    image: ServerRgbaImage,
) {
    const { pixels, scale } = await buildDetectionFrame(image);
    const input = rgbaToPlanar(
        pixels,
        YUNET_INPUT_SIZE,
        YUNET_INPUT_SIZE,
        'bgr',
    );
    const faces = detectFaces(await runner.detect(input), {
        inputWidth: YUNET_INPUT_SIZE,
        inputHeight: YUNET_INPUT_SIZE,
    });
    return {
        faces,
        largest: pickLargestFace(faces),
        scale,
    };
}

async function embedAlignedFace(
    runner: FaceModelRunner,
    image: RgbaImage,
    landmarks: readonly Point[],
): Promise<number[] | null> {
    const matrix = similarityTransformToTemplate(landmarks);
    const aligned = warpAffineRgba(image, matrix, FACE_ALIGN_SIZE);
    const input = rgbaToPlanar(
        aligned,
        FACE_ALIGN_SIZE,
        FACE_ALIGN_SIZE,
        'rgb',
    );
    const raw = await runner.embed(input);
    return raw ? l2Normalize(raw) : null;
}

/**
 * Baca wajah terbesar dari gambar RGBA resolusi penuh; null bila tidak ada
 * wajah. Melempar bila inferensi atau alignment gagal (pemanggil memutuskan).
 */
export async function readFaceFromRgba(
    runner: FaceModelRunner,
    image: ServerRgbaImage,
): Promise<FaceReading | null> {
    const { faces, largest, scale } = await detectLargestFace(runner, image);
    if (!largest) return null;
    // Landmark ada di koordinat frame yang diperkecil; kembalikan ke resolusi penuh.
    const landmarks = largest.landmarks.map(
        (p): Point => [p[0] / scale, p[1] / scale],
    );
    const embedding = await embedAlignedFace(runner, image, landmarks);
    if (!embedding) return null;
    return {
        embedding,
        quality: largest.score,
        faceCount: faces.length,
        secondFaceAreaRatio: secondFaceAreaRatio(faces),
    };
}
