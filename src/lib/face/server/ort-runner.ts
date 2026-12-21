/**
 * Runner ORT di Node: YuNet + SFace lewat onnxruntime-web (export `node`,
 * backend WASM satu thread). Model dibaca dari public/models/face (diisi
 * scripts/fetch-face-assets.mjs; di image, salinan /app/public).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type * as Ort from 'onnxruntime-web';
import { FACE_ALIGN_SIZE, YUNET_INPUT_SIZE } from '../constants';
import { readYuNetOutputs, type YuNetOutputs } from '../yunet';
import type { FaceModelRunner } from './pipeline';

export const YUNET_MODEL_FILE = 'face_detection_yunet_2023mar.onnx';
export const SFACE_MODEL_FILE = 'face_recognition_sface_2021dec.onnx';
const SFACE_OUTPUT_NAME = 'fc1';
/** Hanya galat: SFace memuntahkan ratusan peringatan di log bila lebih rendah. */
const ORT_LOG_SEVERITY_ERROR = 3;

export function defaultModelDir(): string {
    return path.join(process.cwd(), 'public', 'models', 'face');
}

type Session = Ort.InferenceSession;
type SessionResult = Ort.InferenceSession.OnnxValueMapType;

function toOutputs(result: SessionResult): YuNetOutputs {
    return readYuNetOutputs(result as Record<string, Ort.Tensor>);
}

async function runSingle(
    ort: typeof Ort,
    session: Session,
    input: Float32Array,
    size: number,
): Promise<SessionResult> {
    const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
    return session.run({ [session.inputNames[0]]: tensor });
}

/** Muat kedua model; melempar bila berkas model atau runtime ORT tidak ada. */
export async function createOrtRunner(
    modelDir: string = defaultModelDir(),
): Promise<FaceModelRunner> {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const [yunet, sface] = await Promise.all([
        readFile(path.join(modelDir, YUNET_MODEL_FILE)),
        readFile(path.join(modelDir, SFACE_MODEL_FILE)),
    ]);
    const options = {
        executionProviders: ['wasm'],
        logSeverityLevel: ORT_LOG_SEVERITY_ERROR,
    } as const;
    const [detector, recognizer] = await Promise.all([
        ort.InferenceSession.create(new Uint8Array(yunet), options),
        ort.InferenceSession.create(new Uint8Array(sface), options),
    ]);
    return {
        async detect(input) {
            return toOutputs(
                await runSingle(ort, detector, input, YUNET_INPUT_SIZE),
            );
        },
        async embed(input) {
            const result = await runSingle(
                ort,
                recognizer,
                input,
                FACE_ALIGN_SIZE,
            );
            const raw = result[SFACE_OUTPUT_NAME]?.data as
                | Float32Array
                | undefined;
            return raw ? Float32Array.from(raw) : null;
        },
    };
}
