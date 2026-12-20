/**
 * Content-Security-Policy per path.
 *
 * Kiosk (/kiosk) menjalankan model wajah lewat onnxruntime-web (WebAssembly)
 * di browser, sehingga butuh 'wasm-unsafe-eval' (izin KOMPILASI WASM, bukan
 * eval JavaScript). Halaman lain tidak berubah.
 */
const KIOSK_PATH_PREFIX = '/kiosk';

function isKioskPath(pathname: string): boolean {
    return (
        pathname === KIOSK_PATH_PREFIX ||
        pathname.startsWith(`${KIOSK_PATH_PREFIX}/`)
    );
}

export function buildContentSecurityPolicy(pathname: string): string {
    const scriptSrc = isKioskPath(pathname)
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
