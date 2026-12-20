import { describe, it, expect } from 'vitest';
import { buildContentSecurityPolicy } from '../csp';

const BASELINE =
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; font-src 'self' data:; connect-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self';";

describe('buildContentSecurityPolicy', () => {
    it.each(['/kiosk', '/kiosk/attendance', '/kiosk/production/abc'])(
        'allows WASM compilation on %s',
        (pathname) => {
            const csp = buildContentSecurityPolicy(pathname);
            expect(csp).toContain(
                "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';",
            );
            expect(csp).not.toContain("'unsafe-eval'");
        },
    );

    it.each([
        '/',
        '/login',
        '/dashboard',
        '/hrd/attendance',
        '/my/attendance',
        '/api/health',
        '/kiosks',
        '/kiosk-admin',
        '/admin/kiosk',
    ])('leaves %s exactly as before', (pathname) => {
        expect(buildContentSecurityPolicy(pathname)).toBe(BASELINE);
    });

    it('only differs from the baseline in script-src for the kiosk', () => {
        const kiosk = buildContentSecurityPolicy('/kiosk/attendance');
        expect(kiosk.replace(" 'wasm-unsafe-eval'", '')).toBe(BASELINE);
    });
});
