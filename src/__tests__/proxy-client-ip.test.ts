import { describe, it, expect, vi, beforeEach } from 'vitest';

const limit = vi.hoisted(() => vi.fn(() => ({ success: false })));

vi.mock('@/lib/api/rate-limit', () => ({ rateLimit: limit }));
// Handler auth() dikembalikan apa adanya supaya callback proxy bisa dipanggil langsung.
vi.mock('next-auth', () => ({
    default: () => ({ auth: (handler: unknown) => handler }),
}));
vi.mock('../auth.config', () => ({ authConfig: {} }));
vi.mock('next/server', () => ({
    NextResponse: class extends Response {
        static next() {
            return new Response(null);
        }
    },
}));

import proxy from '../proxy';

function call(headers: Record<string, string>) {
    const url = new URL('https://acme.polyflow.uk/api/ping');
    const request = {
        url: url.toString(),
        nextUrl: url,
        headers: new Headers({ host: url.host, ...headers }),
    };
    return (proxy as unknown as (req: typeof request) => Response)(request);
}

describe('proxy rate limit API', () => {
    beforeEach(() => limit.mockClear());

    it('memakai x-real-ip, bukan elemen pertama x-forwarded-for dari klien', () => {
        const response = call({
            'x-forwarded-for': '1.1.1.1, 10.2.2.2',
            'x-real-ip': '10.2.2.2',
        });

        expect(response.status).toBe(429);
        expect(limit).toHaveBeenCalledWith('10.2.2.2');
    });

    it('tetap 127.0.0.1 bila tidak ada header alamat', () => {
        call({});

        expect(limit).toHaveBeenCalledWith('127.0.0.1');
    });
});
