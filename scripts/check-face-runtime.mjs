#!/usr/bin/env node
/**
 * Memeriksa mesin wajah SERVER di image akhir (dipanggil Dockerfile, stage
 * runner): berkas model + runtime ORT (node) ada, sharp bisa dimuat (biner
 * native ikut ter-trace), dan sesi YuNet bisa dibuat. Gagal keras (exit 1)
 * supaya image tanpa aset wajah tidak pernah terbit.
 *
 * Dijalankan dari akar aplikasi: node scripts/check-face-runtime.mjs
 */
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const ROOT = process.cwd();
const ORT_DIST = path.join('node_modules', 'onnxruntime-web', 'dist');
const REQUIRED_FILES = [
    path.join(ORT_DIST, 'ort.node.min.mjs'),
    path.join(ORT_DIST, 'ort-wasm-simd-threaded.mjs'),
    path.join(ORT_DIST, 'ort-wasm-simd-threaded.wasm'),
    path.join('public', 'models', 'face', 'face_detection_yunet_2023mar.onnx'),
    path.join('public', 'models', 'face', 'face_recognition_sface_2021dec.onnx'),
];
const LOG_SEVERITY_ERROR = 3;

function fail(message) {
    console.error(`check-face-runtime: ${message}`);
    process.exit(1);
}

function assertFilesExist() {
    for (const file of REQUIRED_FILES) {
        const full = path.join(ROOT, file);
        if (!existsSync(full) || statSync(full).size === 0) {
            fail(`berkas wajib tidak ada atau kosong: ${file}`);
        }
    }
}

async function assertSharpWorks() {
    const sharp = createRequire(path.join(ROOT, 'package.json'))('sharp');
    const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#808080' },
    })
        .png()
        .toBuffer();
    if (png.length === 0) fail('sharp tidak menghasilkan gambar');
}

async function assertOrtLoadsModel() {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    const model = await readFile(
        path.join(ROOT, 'public', 'models', 'face', 'face_detection_yunet_2023mar.onnx'),
    );
    const session = await ort.InferenceSession.create(new Uint8Array(model), {
        executionProviders: ['wasm'],
        logSeverityLevel: LOG_SEVERITY_ERROR,
    });
    if (session.inputNames.length === 0) fail('sesi YuNet tidak punya input');
    await session.release();
}

try {
    assertFilesExist();
    await assertSharpWorks();
    await assertOrtLoadsModel();
    console.log('check-face-runtime: OK');
} catch (error) {
    fail(`${error instanceof Error ? error.name : 'Error'}: ${error instanceof Error ? error.message : String(error)}`);
}
