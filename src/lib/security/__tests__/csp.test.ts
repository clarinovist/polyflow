import { describe, it, expect } from 'vitest';
import { buildContentSecurityPolicy } from '../csp';

const BASELINE =
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; font-src 'self' data:; connect-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self';";

describe('buildContentSecurityPolicy', () => {
    it.each([
        '/kiosk',
        '/kiosk/attendance',
        '/kiosk/production/abc',
        '/my',
        '/my/absensi',
        '/my/gaji',
    ])(
        'allows WASM compilation on %s',
        (pathname) => {
            const csp = buildContentSecurityPolicy(pathname);
            expect(csp).toContain(
                "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';",
            );
            expect(csp).not.toContain("'unsafe-eval'");
        },
    );

    it('allows WASM compilation on the exact HRD face reference page only', () => {
        const csp = buildContentSecurityPolicy('/hrd/attendance/face-reference');

        expect(csp).toContain(
            "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';",
        );
        expect(csp).not.toContain("'unsafe-eval'");
        expect(csp.replace(" 'wasm-unsafe-eval'", '')).toBe(BASELINE);
    });

    it.each([
        '/',
        '/login',
        '/dashboard',
        '/hrd/attendance',
        '/hrd',
        '/hrd/attendance/face-reference/x',
        '/hrd/attendance/face-reference/',
        '/hrd/attendance/face-referencex',
        '/hrd/attendance/face',
        '/dashboard/settings',
        '/api/health',
        '/kiosks',
        '/kiosk-admin',
        '/admin/kiosk',
        '/myself',
        '/mystuff',
        '/my-account',
        '/api/my/absensi',
    ])('leaves %s exactly as before', (pathname) => {
        expect(buildContentSecurityPolicy(pathname)).toBe(BASELINE);
    });

    it.each(['/kiosk/attendance', '/my/absensi'])(
        'only differs from the baseline in script-src on %s',
        (pathname) => {
            const csp = buildContentSecurityPolicy(pathname);
            expect(csp.replace(" 'wasm-unsafe-eval'", '')).toBe(BASELINE);
        },
    );
});
