/**
 * Content-Security-Policy per path.
 *
 * Hanya kiosk (/kiosk) yang masih menjalankan model wajah di browser lewat
 * onnxruntime-web (WebAssembly; saran nama live), sehingga butuh
 * 'wasm-unsafe-eval' (izin KOMPILASI WASM, bukan eval JavaScript). Portal
 * karyawan (/my) dan halaman data wajah HRD sekarang dikerjakan server, jadi
 * tidak lagi membutuhkannya. Halaman lain tidak berubah.
 */
const WASM_PATH_PREFIXES = ['/kiosk'] as const;

function needsWasm(pathname: string): boolean {
    return WASM_PATH_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
}

export function buildContentSecurityPolicy(pathname: string): string {
    const scriptSrc = needsWasm(pathname)
        ? "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"
        : "script-src 'self' 'unsafe-inline'";
    return (
        [
            "default-src 'self'",
            scriptSrc,
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: https: blob:",
            "font-src 'self' data:",
            "connect-src 'self' https:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
        ].join('; ') + ';'
    );
}
