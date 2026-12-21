import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));
vi.mock('@/lib/storage/r2', () => ({
    r2Client: { send: sendMock },
    BUCKET: 'test-bucket',
}));

import {
    loadSelfieBytes,
    readObjectFromR2,
    selfieKeyForTenant,
    SelfieLoadError,
    SELFIE_MAX_BYTES,
} from '../selfie-loader';

const URL_OK = '/api/images/acme/attendance/emp-1/clock_in-abc.jpg';
const bytes = (n: number) => new Uint8Array(n).fill(7);

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
    try {
        await promise;
    } catch (error) {
        return error instanceof SelfieLoadError ? error.code : 'OTHER';
    }
    return undefined;
}

beforeEach(() => {
    sendMock.mockReset();
});

describe('selfieKeyForTenant', () => {
    it('returns the object key without the image proxy prefix', () => {
        expect(selfieKeyForTenant(URL_OK, 'acme')).toBe(
            'acme/attendance/emp-1/clock_in-abc.jpg',
        );
    });

    it('matches the tenant case-insensitively', () => {
        expect(selfieKeyForTenant(URL_OK, 'ACME')).toBe(
            'acme/attendance/emp-1/clock_in-abc.jpg',
        );
    });

    it.each([
        'https://evil.example/x.jpg',
        '/api/images/acme/attendance/emp-1/../../other/x.jpg',
        '/api/images/acme/production/x/1.jpg',
        '/api/images/acme/attendance/emp-1/a.jpg?x=1',
        '',
    ])('rejects an invalid selfie URL (%s)', (url) => {
        expect(() => selfieKeyForTenant(url, 'acme')).toThrow(SelfieLoadError);
    });

    it('rejects a key that belongs to another tenant', () => {
        expect(() => selfieKeyForTenant(URL_OK, 'globex')).toThrow(
            expect.objectContaining({ code: 'WRONG_TENANT' }),
        );
    });

    it('rejects an empty tenant prefix', () => {
        expect(() => selfieKeyForTenant(URL_OK, '')).toThrow(
            expect.objectContaining({ code: 'WRONG_TENANT' }),
        );
    });
});

describe('loadSelfieBytes', () => {
    it('reads the object for the tenant from the injected reader', async () => {
        const read = vi.fn(async () => bytes(10));

        const result = await loadSelfieBytes(URL_OK, 'acme', read);

        expect(result).toHaveLength(10);
        expect(read).toHaveBeenCalledWith(
            'acme/attendance/emp-1/clock_in-abc.jpg',
            expect.any(AbortSignal),
        );
    });

    it('does not read anything for a foreign tenant key', async () => {
        const read = vi.fn(async () => bytes(10));

        const code = await codeOf(loadSelfieBytes(URL_OK, 'globex', read));

        expect(code).toBe('WRONG_TENANT');
        expect(read).not.toHaveBeenCalled();
    });

    it('fails when the object has no body', async () => {
        const code = await codeOf(
            loadSelfieBytes(URL_OK, 'acme', async () => null),
        );

        expect(code).toBe('EMPTY_BODY');
    });

    it('fails when the object is empty', async () => {
        const code = await codeOf(
            loadSelfieBytes(URL_OK, 'acme', async () => bytes(0)),
        );

        expect(code).toBe('EMPTY_BODY');
    });

    it('fails when the object is larger than the limit', async () => {
        const code = await codeOf(
            loadSelfieBytes(URL_OK, 'acme', async () => bytes(SELFIE_MAX_BYTES + 1)),
        );

        expect(code).toBe('TOO_LARGE');
    });

    it('times out a read that never finishes and aborts it', async () => {
        let receivedSignal: AbortSignal | undefined;
        const hang = (_key: string, signal: AbortSignal) => {
            receivedSignal = signal;
            return new Promise<Uint8Array | null>(() => undefined);
        };

        const code = await codeOf(loadSelfieBytes(URL_OK, 'acme', hang, 20));

        expect(code).toBe('TIMEOUT');
        expect(receivedSignal?.aborted).toBe(true);
    });

    it('propagates storage errors without wrapping them', async () => {
        const failing = async () => {
            throw new Error('NoSuchKey');
        };

        await expect(loadSelfieBytes(URL_OK, 'acme', failing)).rejects.toThrow(
            'NoSuchKey',
        );
    });
});

describe('readObjectFromR2', () => {
    it('sends a GetObject for the bucket and key and returns the body bytes', async () => {
        sendMock.mockResolvedValue({
            ContentLength: 3,
            Body: { transformToByteArray: async () => bytes(3) },
        });
        const controller = new AbortController();

        const result = await readObjectFromR2('acme/attendance/e/a.jpg', controller.signal);

        expect(result).toHaveLength(3);
        const [command, options] = sendMock.mock.calls[0];
        expect(command.input).toEqual({
            Bucket: 'test-bucket',
            Key: 'acme/attendance/e/a.jpg',
        });
        expect(options).toEqual({ abortSignal: controller.signal });
    });

    it('returns null when the response has no body', async () => {
        sendMock.mockResolvedValue({});

        const result = await readObjectFromR2('k', new AbortController().signal);

        expect(result).toBeNull();
    });

    it('rejects an oversized object before reading the body', async () => {
        const transform = vi.fn();
        sendMock.mockResolvedValue({
            ContentLength: SELFIE_MAX_BYTES + 1,
            Body: { transformToByteArray: transform },
        });

        await expect(
            readObjectFromR2('k', new AbortController().signal),
        ).rejects.toThrow(SelfieLoadError);
        expect(transform).not.toHaveBeenCalled();
    });
});
