import type { NextConfig } from 'next';

/**
 * Aset model wajah (YuNet/SFace ~38 MB) dan WASM onnxruntime-web disajikan
 * statis dari public/ (diisi scripts/fetch-face-assets.mjs saat build). Nama
 * berkas tidak ber-hash, jadi masa simpan dibatasi: model berversi di nama
 * (ganti model = ganti nama berkas) 30 hari; runtime ort 7 hari. Tanpa ini
 * tiap pembukaan /my atau /kiosk mengunduh ulang lewat data seluler.
 */
const FACE_MODEL_CACHE_CONTROL = 'public, max-age=2592000';
const FACE_ORT_CACHE_CONTROL = 'public, max-age=604800';

/**
 * Mesin wajah SERVER memuat onnxruntime-web (export `node`) dan sharp lewat
 * require/import biasa, bukan dibundel. Berkas WASM ORT dimuat lewat path
 * runtime (tidak terlihat penelusur statis), jadi dimasukkan eksplisit ke trace
 * route yang memanggil job wajah (selfie /my, kiosk, halaman data wajah HRD).
 * Dockerfile memeriksa hasilnya di image akhir (scripts/check-face-runtime.mjs).
 */
const ORT_NODE_TRACE_FILES = [
    './node_modules/onnxruntime-web/package.json',
    './node_modules/onnxruntime-web/dist/ort.node.min.mjs',
    './node_modules/onnxruntime-web/dist/ort.node.min.js',
    './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
    './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
    './node_modules/onnxruntime-common/package.json',
    './node_modules/onnxruntime-common/dist/**/*',
];

const nextConfig: NextConfig = {
    output: 'standalone',
    serverExternalPackages: ['onnxruntime-web', 'sharp'],
    outputFileTracingIncludes: {
        '/my/absensi': ORT_NODE_TRACE_FILES,
        '/kiosk/**': ORT_NODE_TRACE_FILES,
        '/hrd/attendance/face-reference': ORT_NODE_TRACE_FILES,
    },
    poweredByHeader: false,
    // Version-skew protection: with an id per deployment the client compares
    // its id against the server's and hard-navigates (full reload) on a
    // mismatch, instead of leaving a stale tab on a broken client-side
    // navigation. Unset locally, so dev/test behaviour is unchanged.
    deploymentId: process.env.NEXT_DEPLOYMENT_ID || undefined,
    experimental: {
        // Reverse-proxy (Caddy) multi-tenant: Server Actions dari
        // *.polyflow.uk harus diterima meski Host internal berbeda.
        // Temuan F12: x-forwarded-host mismatch meng-abort 1 aksi.
        serverActions: {
            allowedOrigins: ['*.polyflow.uk', 'polyflow.uk'],
        },
    },
    async headers() {
        return [
            {
                source: '/models/face/:path*',
                headers: [
                    { key: 'Cache-Control', value: FACE_MODEL_CACHE_CONTROL },
                ],
            },
            {
                source: '/ort/:path*',
                headers: [
                    { key: 'Cache-Control', value: FACE_ORT_CACHE_CONTROL },
                ],
            },
        ];
    },
    async redirects() {
        return [
            {
                source: '/sales/mobile',
                destination: '/field/sales',
                permanent: false,
            },
            {
                source: '/sales/mobile/:path*',
                destination: '/field/sales/:path*',
                permanent: false,
            },
            // Legacy maklon di bawah /dashboard → modul /maklon (query ikut).
            {
                source: '/dashboard/maklon/:path*',
                destination: '/maklon/:path*',
                permanent: true,
            },
            // Penawaran sudah dilebur ke Sales Order. /sales/quotations (list)
            // tetap page.tsx karena juga dipakai sebagai key permission.
            {
                source: '/sales/quotations/create',
                destination: '/sales/orders/create?intent=quotation',
                permanent: true,
            },
            {
                source: '/sales/quotations/:id/edit',
                destination: '/sales/orders/:id/edit',
                permanent: true,
            },
            {
                source: '/sales/quotations/:id',
                destination: '/sales/orders/:id',
                permanent: true,
            },
        ];
    },
};

export default nextConfig;
