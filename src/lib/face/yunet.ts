import {
    YUNET_NMS_THRESHOLD,
    YUNET_SCORE_THRESHOLD,
    YUNET_STRIDES,
    YUNET_TOP_K,
} from './constants';

export type Point = readonly [number, number];

export interface DetectedFace {
    x: number;
    y: number;
    width: number;
    height: number;
    /** Urutan: mata kanan, mata kiri, ujung hidung, mulut kanan, mulut kiri. */
    landmarks: readonly Point[];
    score: number;
}

/** Keluaran mentah YuNet per stride (8, 16, 32), tensor [1,N,C] diratakan. */
export interface YuNetOutputs {
    cls: readonly ArrayLike<number>[];
    obj: readonly ArrayLike<number>[];
    bbox: readonly ArrayLike<number>[];
    kps: readonly ArrayLike<number>[];
}

export interface DecodeOptions {
    inputWidth: number;
    inputHeight: number;
    scoreThreshold?: number;
}

const LANDMARK_COUNT = 5;
const BBOX_VALUES = 4;
const KPS_VALUES = LANDMARK_COUNT * 2;

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

function decodeCell(
    index: number,
    col: number,
    row: number,
    stride: number,
    bbox: ArrayLike<number>,
    kps: ArrayLike<number>,
    score: number,
): DetectedFace {
    const cx = (col + bbox[index * BBOX_VALUES]) * stride;
    const cy = (row + bbox[index * BBOX_VALUES + 1]) * stride;
    const width = Math.exp(bbox[index * BBOX_VALUES + 2]) * stride;
    const height = Math.exp(bbox[index * BBOX_VALUES + 3]) * stride;
    const landmarks: Point[] = [];
    for (let n = 0; n < LANDMARK_COUNT; n += 1) {
        landmarks.push([
            (kps[index * KPS_VALUES + 2 * n] + col) * stride,
            (kps[index * KPS_VALUES + 2 * n + 1] + row) * stride,
        ]);
    }
    return {
        x: cx - width / 2,
        y: cy - height / 2,
        width,
        height,
        landmarks,
        score,
    };
}

/**
 * Decode keluaran multi-stride YuNet 2023mar menjadi kandidat wajah (sebelum
 * NMS). Port dari opencv modules/objdetect/src/face_detect.cpp,
 * FaceDetectorYNImpl::postProcess: skor = sqrt(clamp(cls) * clamp(obj)),
 * bbox = (cx, cy dari offset sel, w/h = exp(.) * stride), landmark = (offset +
 * sel) * stride.
 */
export function decodeYuNet(
    outputs: YuNetOutputs,
    {
        inputWidth,
        inputHeight,
        scoreThreshold = YUNET_SCORE_THRESHOLD,
    }: DecodeOptions,
): DetectedFace[] {
    const faces: DetectedFace[] = [];
    YUNET_STRIDES.forEach((stride, level) => {
        const cols = Math.floor(inputWidth / stride);
        const rows = Math.floor(inputHeight / stride);
        for (let row = 0; row < rows; row += 1) {
            for (let col = 0; col < cols; col += 1) {
                const index = row * cols + col;
                const score = Math.sqrt(
                    clamp01(outputs.cls[level][index]) *
                        clamp01(outputs.obj[level][index]),
                );
                if (score < scoreThreshold) continue;
                faces.push(
                    decodeCell(
                        index,
                        col,
                        row,
                        stride,
                        outputs.bbox[level],
                        outputs.kps[level],
                        score,
                    ),
                );
            }
        }
    });
    return faces;
}

function intersectionOverUnion(a: DetectedFace, b: DetectedFace): number {
    const overlapW =
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const overlapH =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (overlapW <= 0 || overlapH <= 0) return 0;
    const intersection = overlapW * overlapH;
    const union = a.width * a.height + b.width * b.height - intersection;
    return union <= 0 ? 0 : intersection / union;
}

/** Greedy NMS urut skor; menekan kotak dengan IoU >= iouThreshold. */
export function nonMaxSuppression(
    faces: readonly DetectedFace[],
    iouThreshold = YUNET_NMS_THRESHOLD,
    topK = YUNET_TOP_K,
): DetectedFace[] {
    const sorted = [...faces].sort((a, b) => b.score - a.score).slice(0, topK);
    const kept: DetectedFace[] = [];
    for (const candidate of sorted) {
        const isSuppressed = kept.some(
            (face) => intersectionOverUnion(face, candidate) >= iouThreshold,
        );
        if (!isSuppressed) kept.push(candidate);
    }
    return kept;
}

/**
 * Ambil keluaran per stride dari hasil sesi ORT (nama cls_8, obj_16, dst.).
 * Dipakai mesin browser dan mesin server; hanya `data` tiap tensor yang dibaca.
 */
export function readYuNetOutputs(
    result: Readonly<Record<string, { readonly data: unknown }>>,
): YuNetOutputs {
    const read = (prefix: string) =>
        YUNET_STRIDES.map(
            (stride) => result[`${prefix}_${stride}`].data as Float32Array,
        );
    return {
        cls: read('cls'),
        obj: read('obj'),
        bbox: read('bbox'),
        kps: read('kps'),
    };
}

export function detectFaces(
    outputs: YuNetOutputs,
    options: DecodeOptions,
): DetectedFace[] {
    return nonMaxSuppression(decodeYuNet(outputs, options));
}

const faceArea = (face: DetectedFace) => face.width * face.height;

/**
 * Luas kotak wajah terbesar kedua dibagi luas wajah terbesar; 0 bila hanya ada
 * satu wajah. Dipakai kiosk untuk membedakan orang di depan kamera dari orang
 * yang antre di belakang.
 */
export function secondFaceAreaRatio(faces: readonly DetectedFace[]): number {
    const areas = faces.map(faceArea).sort((a, b) => b - a);
    if (areas.length < 2 || areas[0] <= 0) return 0;
    return areas[1] / areas[0];
}

/** Wajah terbesar (luas kotak) — dianggap orang yang sedang di depan kiosk. */
export function pickLargestFace(
    faces: readonly DetectedFace[],
): DetectedFace | null {
    let largest: DetectedFace | null = null;
    for (const face of faces) {
        if (
            !largest ||
            face.width * face.height > largest.width * largest.height
        )
            largest = face;
    }
    return largest;
}
