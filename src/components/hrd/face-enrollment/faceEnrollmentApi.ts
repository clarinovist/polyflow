import { compressImageBlob } from '@/lib/media/compress-image';
import type { FaceEnrollmentResult } from '@/lib/face/enrollment-types';

const UPLOAD_URL = '/api/upload/face-reference';
const MAX_SIDE_PX = 1280;
const JPEG_QUALITY = 0.85;
const NETWORK_MESSAGE = 'Gagal mengirim foto. Periksa koneksi lalu coba lagi.';
const UNEXPECTED_MESSAGE =
    'Balasan server tidak dikenali. Muat ulang halaman (masuk lagi bila diminta), lalu coba lagi.';

export type UploadResponse =
    | { ok: true; result: FaceEnrollmentResult }
    | { ok: false; error: string };

/**
 * Sengaja tanpa fallback ke berkas asli: berkas yang tidak bisa di-decode
 * (mis. HEIC di Chrome) tidak boleh terkirim berlabel JPEG.
 */
export function prepareFacePhoto(file: File): Promise<File> {
    return compressImageBlob(file, {
        maxSide: MAX_SIDE_PX,
        quality: JPEG_QUALITY,
        mimeType: 'image/jpeg',
        fileName: 'foto-wajah.jpg',
    });
}

function parseResponse(body: unknown): UploadResponse {
    const reply = body as {
        success?: unknown;
        data?: { status?: unknown };
        error?: unknown;
    } | null;
    if (reply?.success === true && typeof reply.data?.status === 'string') {
        return { ok: true, result: reply.data as FaceEnrollmentResult };
    }
    if (reply?.success === false && typeof reply.error === 'string') {
        return { ok: false, error: reply.error };
    }
    return { ok: false, error: UNEXPECTED_MESSAGE };
}

/** Tidak pernah melempar: setiap kegagalan jadi pesan untuk HRD. */
export async function sendFacePhoto(
    employeeId: string,
    file: File,
    confirm: boolean,
): Promise<UploadResponse> {
    const form = new FormData();
    form.append('file', file);
    form.append('employeeId', employeeId);
    if (confirm) form.append('confirm', 'true');
    let response: Response;
    try {
        response = await fetch(UPLOAD_URL, { method: 'POST', body: form });
    } catch {
        return { ok: false, error: NETWORK_MESSAGE };
    }
    try {
        return parseResponse(await response.json());
    } catch {
        return { ok: false, error: UNEXPECTED_MESSAGE };
    }
}
