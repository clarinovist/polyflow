import { deleteFacePhoto, uploadToR2 } from '@/lib/storage/r2';
import {
    UnreadableFaceImageError,
    type FaceEnrollmentDeps,
} from './face-enrollment-service';

/**
 * Dependensi nyata pendaftaran foto HRD. Mesin wajah dimuat MALAS (lihat
 * server-face-deps.ts). Foto unggahan tidak dicerminkan, beda dengan selfie.
 */
export const defaultFaceEnrollmentDeps: FaceEnrollmentDeps = {
    async analyze(bytes) {
        const { getServerFaceEngine } =
            await import('@/lib/face/server/engine');
        try {
            return await getServerFaceEngine().analyzeImageBuffer(bytes, {
                mirror: false,
            });
        } catch (error) {
            // Hanya saat gagal: bedakan berkas rusak dari mesin yang bermasalah.
            const { decodeToRgba } = await import('@/lib/face/server/decode');
            await decodeToRgba(bytes).catch(() => {
                throw new UnreadableFaceImageError();
            });
            throw error;
        }
    },
    upload: uploadToR2,
    remove: deleteFacePhoto,
};
