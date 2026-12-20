#!/usr/bin/env node
/**
 * Menyiapkan aset saran wajah kiosk di public/ (TIDAK di-commit; lihat .gitignore):
 *   public/models/face/*.onnx  <- unduh dari OpenCV Zoo, sha256 dicek (gagal keras bila beda)
 *   public/ort/*               <- disalin dari node_modules/onnxruntime-web/dist
 *
 * Dipanggil di Dockerfile (stage builder, sebelum next build). Lokal:
 *   node scripts/fetch-face-assets.mjs
 *
 * Model (github.com/opencv/opencv_zoo, file Git LFS lewat media.githubusercontent.com):
 *   YuNet face_detection_yunet_2023mar.onnx   (MIT, 232589 byte)
 *   SFace face_recognition_sface_2021dec.onnx (Apache-2.0, fp32, 38696353 byte)
 */
import { createHash } from 'node:crypto';
import {
    copyFile,
    mkdir,
    readFile,
    rename,
    stat,
    writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_DIR = path.join(ROOT, 'public', 'models', 'face');
const ORT_DIR = path.join(ROOT, 'public', 'ort');
const ORT_DIST = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const ZOO_MEDIA_BASE =
    'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models';
const DOWNLOAD_TIMEOUT_MS = 180_000;

const MODELS = [
    {
        file: 'face_detection_yunet_2023mar.onnx',
        url: `${ZOO_MEDIA_BASE}/face_detection_yunet/face_detection_yunet_2023mar.onnx`,
        sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    },
    {
        file: 'face_recognition_sface_2021dec.onnx',
        url: `${ZOO_MEDIA_BASE}/face_recognition_sface/face_recognition_sface_2021dec.onnx`,
        sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
    },
];

// Berkas yang dimuat browser: ort.wasm.min.mjs mengimpor glue .mjs dan .wasm
// dari folder yang sama (env.wasm.wasmPaths = '/ort/').
const ORT_FILES = [
    'ort.wasm.min.mjs',
    'ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm',
];

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function isValidFile(target, expectedSha) {
    try {
        return sha256(await readFile(target)) === expectedSha;
    } catch {
        return false;
    }
}

async function download(url) {
    const response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
        throw new Error(`Unduh gagal ${response.status}: ${url}`);
    }
    return Buffer.from(await response.arrayBuffer());
}

async function ensureModel({ file, url, sha256: expected }) {
    const target = path.join(MODEL_DIR, file);
    if (await isValidFile(target, expected)) {
        console.log(`[face-assets] ok (sudah ada): ${file}`);
        return;
    }
    const body = await download(url);
    const actual = sha256(body);
    if (actual !== expected) {
        throw new Error(
            `sha256 ${file} tidak cocok: harapan ${expected}, dapat ${actual}`,
        );
    }
    const temporary = `${target}.tmp`;
    await writeFile(temporary, body);
    await rename(temporary, target);
    console.log(`[face-assets] diunduh: ${file} (${body.length} byte)`);
}

async function copyOrtFiles() {
    for (const file of ORT_FILES) {
        const source = path.join(ORT_DIST, file);
        await stat(source).catch(() => {
            throw new Error(
                `${source} tidak ada; jalankan npm ci (onnxruntime-web) dulu`,
            );
        });
        await copyFile(source, path.join(ORT_DIR, file));
        console.log(`[face-assets] disalin: ort/${file}`);
    }
}

async function main() {
    await mkdir(MODEL_DIR, { recursive: true });
    await mkdir(ORT_DIR, { recursive: true });
    for (const model of MODELS) await ensureModel(model);
    await copyOrtFiles();
}

main().catch((error) => {
    console.error(`[face-assets] GAGAL: ${error.message}`);
    process.exit(1);
});
