/**
 * Mesin wajah server: model dimuat malas sekali per proses, inferensi
 * berantrean satu per satu (WASM sinkron memblokir event loop, jadi setiap
 * item memberi giliran ke event loop lebih dulu).
 *
 * Singleton disimpan di globalThis: build standalone dapat menduplikasi modul
 * antar chunk (lihat core/prisma.ts), dan dua salinan berarti model termuat
 * dua kali dengan dua antrean.
 */
import type { FaceReading } from '../browser/face-engine';
import { decodeToRgba, type DecodeOptions } from './decode';
import { createOrtRunner } from './ort-runner';
import { readFaceFromRgba, type FaceModelRunner } from './pipeline';

/** Item menunggu maksimum; lebih dari ini ditolak supaya memori tidak menumpuk. */
export const FACE_ENGINE_MAX_PENDING = 100;
const QUEUE_FULL_MESSAGE = 'Antrean analisis wajah penuh';

export interface ServerFaceEngine {
    /** Analisis gambar (JPEG/PNG/WebP); null bila tidak ada wajah. */
    analyzeImageBuffer(
        buffer: Uint8Array,
        options?: DecodeOptions,
    ): Promise<FaceReading | null>;
}

export interface ServerFaceEngineDeps {
    createRunner: () => Promise<FaceModelRunner>;
    maxPending?: number;
}

const yieldToEventLoop = () =>
    new Promise<void>((resolve) => setImmediate(resolve));

export function createServerFaceEngine({
    createRunner,
    maxPending = FACE_ENGINE_MAX_PENDING,
}: ServerFaceEngineDeps): ServerFaceEngine {
    let runnerPromise: Promise<FaceModelRunner> | null = null;
    let tail: Promise<void> = Promise.resolve();
    let pending = 0;

    const loadRunner = (): Promise<FaceModelRunner> => {
        if (!runnerPromise) {
            runnerPromise = createRunner().catch((error: unknown) => {
                // Gagal muat tidak boleh macet selamanya: panggilan berikutnya mencoba lagi.
                runnerPromise = null;
                throw error;
            });
        }
        return runnerPromise;
    };

    const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
        if (pending >= maxPending) {
            return Promise.reject(new Error(QUEUE_FULL_MESSAGE));
        }
        pending += 1;
        const run = tail.then(yieldToEventLoop).then(task);
        tail = run.then(
            () => undefined,
            () => undefined,
        );
        return run.finally(() => {
            pending -= 1;
        });
    };

    return {
        analyzeImageBuffer(buffer, options) {
            return enqueue(async () => {
                const image = await decodeToRgba(buffer, options);
                return readFaceFromRgba(await loadRunner(), image);
            });
        },
    };
}

const globalForFaceEngine = globalThis as unknown as {
    __polyflowFaceEngine?: ServerFaceEngine;
};

/** Mesin proses ini (satu instans bersama, termasuk antar chunk bundel). */
export function getServerFaceEngine(): ServerFaceEngine {
    if (!globalForFaceEngine.__polyflowFaceEngine) {
        globalForFaceEngine.__polyflowFaceEngine = createServerFaceEngine({
            createRunner: () => createOrtRunner(),
        });
    }
    return globalForFaceEngine.__polyflowFaceEngine;
}
