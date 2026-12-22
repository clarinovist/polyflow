// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ compress: vi.fn() }));
vi.mock('@/lib/media/compress-image', () => ({
    compressImageBlob: mocks.compress,
}));

import { prepareFacePhoto, sendFacePhoto } from '../faceEnrollmentApi';
import { imageFile } from './faceEnrollmentFixtures';

const fetchMock = vi.fn();
const respond = (body: string, status = 200) =>
    fetchMock.mockResolvedValue(new Response(body, { status }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('prepareFacePhoto', () => {
    it('compresses to 1280px JPEG at 0.85', async () => {
        const file = imageFile('a.png');
        mocks.compress.mockResolvedValue(file);

        await prepareFacePhoto(file);

        expect(mocks.compress).toHaveBeenCalledWith(file, {
            maxSide: 1280,
            quality: 0.85,
            mimeType: 'image/jpeg',
            fileName: 'foto-wajah.jpg',
        });
    });

    it('rejects when the browser cannot decode the file (no HEIC fallback)', async () => {
        mocks.compress.mockRejectedValue(new Error('decode'));

        await expect(prepareFacePhoto(imageFile('a.heic'))).rejects.toThrow();
    });
});

describe('sendFacePhoto', () => {
    const saved = { status: 'SAVED', removedSelfieReferences: 0 };

    it('posts file and employeeId, without confirm', async () => {
        respond(JSON.stringify({ success: true, data: saved }));

        const response = await sendFacePhoto('a', imageFile('a.jpg'), false);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('/api/upload/face-reference');
        expect(init.method).toBe('POST');
        expect((init.body as FormData).get('employeeId')).toBe('a');
        expect((init.body as FormData).get('file')).toBeInstanceOf(File);
        expect((init.body as FormData).has('confirm')).toBe(false);
        expect(response).toEqual({ ok: true, result: saved });
    });

    it("sends confirm='true' when HRD confirmed", async () => {
        respond(JSON.stringify({ success: true, data: saved }));

        await sendFacePhoto('a', imageFile('a.jpg'), true);

        expect((fetchMock.mock.calls[0][1].body as FormData).get('confirm')).toBe('true');
    });

    it('passes the server error through', async () => {
        respond(JSON.stringify({ success: false, error: 'Ukuran foto harus di bawah 4 MB.' }), 400);

        await expect(sendFacePhoto('a', imageFile('a.jpg'), false)).resolves.toEqual({
            ok: false,
            error: 'Ukuran foto harus di bawah 4 MB.',
        });
    });

    it('reports a network failure', async () => {
        fetchMock.mockRejectedValue(new TypeError('offline'));

        const response = await sendFacePhoto('a', imageFile('a.jpg'), false);

        expect(response.ok).toBe(false);
        expect(!response.ok && response.error).toMatch(/koneksi/i);
    });

    it.each(['<html>login</html>', '{"data":1}', '{"success":true}', 'null'])(
        'treats an unexpected body %s as an error',
        async (body) => {
            respond(body);

            const response = await sendFacePhoto('a', imageFile('a.jpg'), false);

            expect(!response.ok && response.error).toMatch(/Muat ulang/);
        },
    );
});
