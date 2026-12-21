/**
 * Baca selfie absen langsung dari R2 (bukan lewat HTTP /api/images): URL harus
 * lolos validasi selfie dan key-nya wajib milik tenant yang menjalankan job.
 */
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { isValidAttendancePhotoUrl } from '@/lib/media/attendance-photo-url';
import { BUCKET, r2Client } from '@/lib/storage/r2';

const IMAGE_URL_PREFIX = '/api/images/';
export const SELFIE_READ_TIMEOUT_MS = 15_000;
/** Selfie ponsel biasa < 3 MB; di atas ini dianggap tidak wajar. */
export const SELFIE_MAX_BYTES = 10 * 1024 * 1024;

export type SelfieLoadErrorCode =
    | 'INVALID_URL'
    | 'WRONG_TENANT'
    | 'EMPTY_BODY'
    | 'TOO_LARGE'
    | 'TIMEOUT';

/** Galat terstruktur: hanya kode yang dicatat, tanpa URL atau data karyawan. */
export class SelfieLoadError extends Error {
    constructor(readonly code: SelfieLoadErrorCode) {
        super(`Selfie tidak dapat dimuat (${code})`);
        this.name = 'SelfieLoadError';
    }
}

/** Baca satu objek; null bila objek tidak punya isi. */
export type ObjectReader = (
    key: string,
    signal: AbortSignal,
) => Promise<Uint8Array | null>;

export const readObjectFromR2: ObjectReader = async (key, signal) => {
    const response = await r2Client.send(
        new GetObjectCommand({ Bucket: BUCKET, Key: key }),
        { abortSignal: signal },
    );
    if (!response.Body) return null;
    if ((response.ContentLength ?? 0) > SELFIE_MAX_BYTES) {
        throw new SelfieLoadError('TOO_LARGE');
    }
    return response.Body.transformToByteArray();
};

/** Key R2 dari URL selfie; melempar bila URL tidak valid atau milik tenant lain. */
export function selfieKeyForTenant(url: string, tenantPrefix: string): string {
    const trimmed = url.trim();
    if (!isValidAttendancePhotoUrl(trimmed)) {
        throw new SelfieLoadError('INVALID_URL');
    }
    const key = trimmed.slice(IMAGE_URL_PREFIX.length);
    const owner = key.split('/')[0].toLowerCase();
    if (!tenantPrefix || owner !== tenantPrefix.toLowerCase()) {
        throw new SelfieLoadError('WRONG_TENANT');
    }
    return key;
}

async function readWithTimeout(
    read: ObjectReader,
    key: string,
    timeoutMs: number,
): Promise<Uint8Array | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const timedOut = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
            'abort',
            () => reject(new SelfieLoadError('TIMEOUT')),
            { once: true },
        );
    });
    try {
        return await Promise.race([read(key, controller.signal), timedOut]);
    } finally {
        clearTimeout(timer);
    }
}

export async function loadSelfieBytes(
    url: string,
    tenantPrefix: string,
    read: ObjectReader = readObjectFromR2,
    timeoutMs: number = SELFIE_READ_TIMEOUT_MS,
): Promise<Uint8Array> {
    const key = selfieKeyForTenant(url, tenantPrefix);
    const bytes = await readWithTimeout(read, key, timeoutMs);
    if (!bytes || bytes.byteLength === 0) {
        throw new SelfieLoadError('EMPTY_BODY');
    }
    if (bytes.byteLength > SELFIE_MAX_BYTES) {
        throw new SelfieLoadError('TOO_LARGE');
    }
    return bytes;
}
