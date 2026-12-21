/**
 * Mesin wajah di browser: YuNet (deteksi + 5 landmark) -> alignment 112x112 ->
 * SFace (embedding 128-d), semuanya lewat onnxruntime-web (WASM, 1 thread,
 * tanpa worker proxy sehingga tidak perlu COOP/COEP).
 *
 * Dimuat malas hanya saat fitur menyala. Model dan WASM disajikan same-origin
 * dari public/ (diisi scripts/fetch-face-assets.mjs).
 */
import type * as Ort from 'onnxruntime-web';
import {
    FACE_ALIGN_SIZE,
    FACE_DETECT_MAX_SIDE,
    YUNET_INPUT_SIZE,
    YUNET_STRIDES,
} from '../constants';
import { l2Normalize } from '../embedding';
import { similarityTransformToTemplate, toCanvasTransform } from '../align';
import { detectionScale, rgbaToPlanar } from '../preprocess';
import {
    detectFaces,
    pickLargestFace,
    secondFaceAreaRatio,
    type Point,
    type YuNetOutputs,
} from '../yunet';

export const FACE_ORT_BASE_URL = '/ort/';
const ORT_MODULE_URL = `${FACE_ORT_BASE_URL}ort.wasm.min.mjs`;
const MODEL_BASE_URL = '/models/face/';
const YUNET_MODEL_URL = `${MODEL_BASE_URL}face_detection_yunet_2023mar.onnx`;
const SFACE_MODEL_URL = `${MODEL_BASE_URL}face_recognition_sface_2021dec.onnx`;

/** Batas waktu mengunduh + menyiapkan kedua model (SFace ~38 MB). */
export const FACE_MODEL_LOAD_TIMEOUT_MS = 90_000;

const SFACE_OUTPUT_NAME = 'fc1';

export interface FaceReading {
    /** Embedding wajah terbesar, L2-normal, 128 angka. */
    embedding: number[];
    /** Skor deteksi YuNet 0..1. */
    quality: number;
    /** Jumlah wajah terdeteksi di frame (pendaftaran hanya bila tepat 1). */
    faceCount: number;
    /**
     * Luas wajah terbesar kedua / luas wajah terbesar (0 bila hanya satu wajah).
     * Kiosk menerima wajah dominan walau ada orang kecil di belakangnya.
     */
    secondFaceAreaRatio: number;
}

/** Gambar diam yang bisa dianalisis (selfie lama yang sudah dimuat). */
export type FaceImageSource =
    | HTMLImageElement
    | ImageBitmap
    | HTMLCanvasElement;

export interface AnalyzeImageOptions {
    /** Balik horizontal dulu (selfie tersimpan dicerminkan; frame live tidak). */
    mirror?: boolean;
}

export interface FaceEngine {
    /**
     * Ambil snapshot frame video SEKARANG (sinkron), lalu analisis berurutan.
     * null bila video belum punya frame atau tidak ada wajah.
     */
    analyze(video: HTMLVideoElement): Promise<FaceReading | null>;
    /**
     * Analisis gambar diam dengan pipeline yang sama (deteksi, align, SFace) dan
     * antrean yang sama. null bila gambar kosong atau tidak ada wajah.
     */
    analyzeImage(
        image: FaceImageSource,
        options?: AnalyzeImageOptions,
    ): Promise<FaceReading | null>;
    dispose(): Promise<void>;
}

type OrtModule = typeof Ort;

async function importOrt(): Promise<OrtModule> {
    // Dimuat langsung oleh browser dari public/ (same-origin), di luar bundler.
    return (await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ ORT_MODULE_URL
    )) as OrtModule;
}

async function fetchModel(
    url: string,
    signal: AbortSignal,
): Promise<Uint8Array> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
        throw new Error(`Model wajah gagal diunduh (${response.status})`);
    }
    return new Uint8Array(await response.arrayBuffer());
}

function createCanvas(size: { width: number; height: number }) {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas tidak didukung');
    return { canvas, context };
}

function snapshotFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || video.readyState < 2) return null;
    const { canvas, context } = createCanvas({ width, height });
    // Frame mentah (tidak dicerminkan): CSS scale-x hanya mengubah tampilan.
    context.drawImage(video, 0, 0, width, height);
    return canvas;
}

function imageSize(image: FaceImageSource) {
    if ('naturalWidth' in image) {
        return { width: image.naturalWidth, height: image.naturalHeight };
    }
    return { width: image.width, height: image.height };
}

/** Salin gambar diam ke canvas ukuran aslinya; null bila gambar kosong. */
export function snapshotImage(
    image: FaceImageSource,
    options: AnalyzeImageOptions = {},
): HTMLCanvasElement | null {
    const { width, height } = imageSize(image);
    if (!width || !height) return null;
    const { canvas, context } = createCanvas({ width, height });
    if (options.mirror) {
        context.translate(width, 0);
        context.scale(-1, 1);
    }
    context.drawImage(image, 0, 0, width, height);
    return canvas;
}

interface Sessions {
    ort: OrtModule;
    detector: Ort.InferenceSession;
    recognizer: Ort.InferenceSession;
}

async function createSessions(signal: AbortSignal): Promise<Sessions> {
    const ort = await importOrt();
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = FACE_ORT_BASE_URL;
    const [yunet, sface] = await Promise.all([
        fetchModel(YUNET_MODEL_URL, signal),
        fetchModel(SFACE_MODEL_URL, signal),
    ]);
    const options = { executionProviders: ['wasm'] };
    const [detector, recognizer] = await Promise.all([
        ort.InferenceSession.create(yunet, options),
        ort.InferenceSession.create(sface, options),
    ]);
    return { ort, detector, recognizer };
}

async function detectLargestFace(
    { ort, detector }: Sessions,
    frame: HTMLCanvasElement,
) {
    const scale = detectionScale(
        frame.width,
        frame.height,
        FACE_DETECT_MAX_SIDE,
    );
    const { context } = createCanvas({
        width: YUNET_INPUT_SIZE,
        height: YUNET_INPUT_SIZE,
    });
    // Frame diperkecil di pojok kiri-atas, sisanya hitam (padding OpenCV).
    context.fillStyle = '#000';
    context.fillRect(0, 0, YUNET_INPUT_SIZE, YUNET_INPUT_SIZE);
    context.drawImage(
        frame,
        0,
        0,
        Math.round(frame.width * scale),
        Math.round(frame.height * scale),
    );
    const pixels = context.getImageData(
        0,
        0,
        YUNET_INPUT_SIZE,
        YUNET_INPUT_SIZE,
    ).data;
    const input = new ort.Tensor(
        'float32',
        rgbaToPlanar(pixels, YUNET_INPUT_SIZE, YUNET_INPUT_SIZE, 'bgr'),
        [1, 3, YUNET_INPUT_SIZE, YUNET_INPUT_SIZE],
    );
    const result = await detector.run({ [detector.inputNames[0]]: input });
    const faces = detectFaces(readYuNetOutputs(result), {
        inputWidth: YUNET_INPUT_SIZE,
        inputHeight: YUNET_INPUT_SIZE,
    });
    const largest = pickLargestFace(faces);
    if (!largest) {
        return { faceCount: 0, secondFaceAreaRatio: 0, face: null, scale };
    }
    return {
        faceCount: faces.length,
        secondFaceAreaRatio: secondFaceAreaRatio(faces),
        face: largest,
        scale,
    };
}

function readYuNetOutputs(result: Record<string, Ort.Tensor>): YuNetOutputs {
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

async function embedAlignedFace(
    { ort, recognizer }: Sessions,
    frame: HTMLCanvasElement,
    landmarks: readonly Point[],
): Promise<number[] | null> {
    const matrix = similarityTransformToTemplate(landmarks);
    const { context } = createCanvas({
        width: FACE_ALIGN_SIZE,
        height: FACE_ALIGN_SIZE,
    });
    context.fillStyle = '#000';
    context.fillRect(0, 0, FACE_ALIGN_SIZE, FACE_ALIGN_SIZE);
    context.setTransform(...toCanvasTransform(matrix));
    context.drawImage(frame, 0, 0);
    context.setTransform(1, 0, 0, 1, 0, 0);
    const pixels = context.getImageData(
        0,
        0,
        FACE_ALIGN_SIZE,
        FACE_ALIGN_SIZE,
    ).data;
    const input = new ort.Tensor(
        'float32',
        rgbaToPlanar(pixels, FACE_ALIGN_SIZE, FACE_ALIGN_SIZE, 'rgb'),
        [1, 3, FACE_ALIGN_SIZE, FACE_ALIGN_SIZE],
    );
    const result = await recognizer.run({
        [recognizer.inputNames[0]]: input,
    });
    const raw = result[SFACE_OUTPUT_NAME]?.data as Float32Array | undefined;
    return raw ? l2Normalize(raw) : null;
}

async function analyzeFrame(
    sessions: Sessions,
    frame: HTMLCanvasElement,
): Promise<FaceReading | null> {
    const detection = await detectLargestFace(sessions, frame);
    const { faceCount, face, scale } = detection;
    if (!face) return null;
    // Landmark ada di koordinat frame yang diperkecil; kembalikan ke resolusi penuh.
    const landmarks = face.landmarks.map(
        (p): Point => [p[0] / scale, p[1] / scale],
    );
    const embedding = await embedAlignedFace(sessions, frame, landmarks);
    if (!embedding) return null;
    return {
        embedding,
        quality: face.score,
        faceCount,
        secondFaceAreaRatio: detection.secondFaceAreaRatio,
    };
}

/** Muat model; melempar bila gagal atau melewati batas waktu. */
export async function createFaceEngine(
    timeoutMs: number = FACE_MODEL_LOAD_TIMEOUT_MS,
): Promise<FaceEngine> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let sessions: Sessions;
    try {
        sessions = await Promise.race([
            createSessions(controller.signal),
            new Promise<never>((_, reject) => {
                controller.signal.addEventListener('abort', () =>
                    reject(new Error('Model wajah terlalu lama dimuat')),
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }

    // Satu inferensi pada satu waktu; panggilan berikutnya antre.
    let queue: Promise<unknown> = Promise.resolve();
    const enqueue = (frame: HTMLCanvasElement) => {
        const run = queue.then(() => analyzeFrame(sessions, frame));
        queue = run.catch(() => undefined);
        return run;
    };
    return {
        analyze(video) {
            const frame = snapshotFrame(video);
            if (!frame) return Promise.resolve(null);
            return enqueue(frame);
        },
        analyzeImage(image, options) {
            const frame = snapshotImage(image, options);
            if (!frame) return Promise.resolve(null);
            return enqueue(frame);
        },
        async dispose() {
            await Promise.all([
                sessions.detector.release(),
                sessions.recognizer.release(),
            ]);
        },
    };
}
