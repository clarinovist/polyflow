/**
 * Content-Security-Policy per path.
 *
 * Kiosk (/kiosk) dan portal karyawan (/my) menjalankan model wajah lewat
 * onnxruntime-web (WebAssembly) di browser, sehingga butuh 'wasm-unsafe-eval'
 * (izin KOMPILASI WASM, bukan eval JavaScript). Halaman "bangun data wajah"
 * HRD juga, tetapi hanya path TEPAT itu (tanpa subpath). Halaman lain tidak berubah.
 */
const WASM_PATH_PREFIXES = ['/kiosk', '/my'] as const;
const WASM_EXACT_PATHS = ['/hrd/attendance/face-reference'] as const;

function needsWasm(pathname: string): boolean {
    if ((WASM_EXACT_PATHS as readonly string[]).includes(pathname)) return true;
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
