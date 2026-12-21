import { describe, it, expect, vi } from 'vitest';

// Handler auth() dikembalikan apa adanya supaya callback proxy bisa dipanggil langsung.
vi.mock('next-auth', () => ({
    default: () => ({ auth: (handler: unknown) => handler }),
}));
vi.mock('../auth.config', () => ({ authConfig: {} }));
vi.mock('next/server', () => ({
    NextResponse: {
        next: () => new Response(null),
        redirect: vi.fn(),
    },
}));

import proxy, { config } from '../proxy';

function matcherRegex(): RegExp {
    const [pattern] = config.matcher;
    // Pola Next: '/((?!...).*)' adalah regex mentah atas path.
    return new RegExp(`^${pattern}$`);
}

function requestFor(pathname: string) {
    const url = new URL(`https://pabrik.polyflow.uk${pathname}`);
    return {
        url: url.toString(),
        headers: new Headers({
            host: 'pabrik.polyflow.uk',
            'user-agent': 'Mozilla/5.0 (Linux; Android 14; Tablet)',
        }),
        nextUrl: url,
    };
}

describe('proxy matcher untuk aset saran wajah', () => {
    it.each([
        '/models/face/face_detection_yunet_2023mar.onnx',
        '/models/face/face_recognition_sface_2021dec.onnx',
        '/ort/ort.wasm.min.mjs',
        '/ort/ort-wasm-simd-threaded.wasm',
    ])('melewati proxy/auth untuk %s (kiosk publik)', (pathname) => {
        expect(matcherRegex().test(pathname)).toBe(false);
    });

    it.each([
        '/kiosk/attendance',
        '/login',
        '/dashboard',
        '/orders',
        '/ortho',
        '/models',
        '/models/other/file.onnx',
        '/images-not-really',
    ])('tetap dicegat untuk %s', (pathname) => {
        // '/images-not-really' diawali "images" sehingga memang dikecualikan sejak dulu.
        const isIntercepted = matcherRegex().test(pathname);
        expect(isIntercepted).toBe(pathname !== '/images-not-really');
    });
});

async function callProxy(pathname: string): Promise<Response> {
    return (await proxy(requestFor(pathname) as never, {} as never)) as Response;
}

describe('proxy Content-Security-Policy', () => {
    it("menambah 'wasm-unsafe-eval' hanya di /kiosk", async () => {
        const kiosk = await callProxy('/kiosk/attendance');
        const my = await callProxy('/my/absensi');
        const faceReference = await callProxy('/hrd/attendance/face-reference');
        const dashboard = await callProxy('/dashboard');

        expect(kiosk.headers.get('Content-Security-Policy')).toContain(
            "'wasm-unsafe-eval'",
        );
        for (const response of [my, faceReference, dashboard]) {
            expect(response.headers.get('Content-Security-Policy')).not.toContain(
                'wasm-unsafe-eval',
            );
        }
    });
});
