/**
 * Content-Security-Policy per path.
 *
 * Kiosk (/kiosk) dan portal karyawan (/my) menjalankan model wajah lewat
 * onnxruntime-web (WebAssembly) di browser, sehingga butuh 'wasm-unsafe-eval'
 * (izin KOMPILASI WASM, bukan eval JavaScript). Halaman lain tidak berubah.
 */
const WASM_PATH_PREFIXES = ['/kiosk', '/my'] as const;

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
