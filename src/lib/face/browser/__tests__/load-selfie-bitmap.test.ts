import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadSelfieBitmap } from '../load-selfie-bitmap';

const URL_PATH = '/api/images/t/attendance/e1/a.jpg';
const BITMAP = { width: 1, height: 1 };

const respond = (init: { ok?: boolean; status?: number; type?: string }) => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    headers: new Headers(init.type ? { 'content-type': init.type } : {}),
    blob: async () => new Blob(['x'], { type: init.type }),
});

beforeEach(() => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => BITMAP));
});

afterEach(() => vi.unstubAllGlobals());

describe('loadSelfieBitmap', () => {
    it('fetches same-origin with credentials and decodes the blob', async () => {
        const fetchMock = vi.fn(async () => respond({ type: 'image/jpeg' }));
        vi.stubGlobal('fetch', fetchMock);

        const result = await loadSelfieBitmap(URL_PATH);

        expect(result).toBe(BITMAP);
        expect(fetchMock).toHaveBeenCalledWith(URL_PATH, {
            credentials: 'same-origin',
        });
    });

    it('fails loudly on a non-ok response', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => respond({ ok: false, status: 403 })));

        await expect(loadSelfieBitmap(URL_PATH)).rejects.toThrow('403');
    });

    it('rejects a response that is not an image', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => respond({ type: 'text/html' })));

        await expect(loadSelfieBitmap(URL_PATH)).rejects.toThrow('bukan gambar');
    });
});
