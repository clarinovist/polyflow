import { STORED_SELFIE_IS_MIRRORED } from '@/lib/face/constants';
import { loadSelfieBytes } from '@/lib/face/server/selfie-loader';
import type { FaceServerDeps } from './server-face-reference-service';

/**
 * Dependensi nyata: selfie dibaca langsung dari R2 (wajib milik tenant) lalu
 * dianalisis mesin server. Selfie tersimpan dicerminkan, jadi dibalik dulu.
 *
 * Mesin (sharp + ORT, modul native) dimuat MALAS di sini, bukan di puncak
 * modul: modul ini ikut terimpor oleh action absen, dan kegagalan memuat
 * biner native tidak boleh sampai menjatuhkan action absen (absen tidak
 * pernah gagal karena wajah).
 */
export const defaultFaceServerDeps: FaceServerDeps = {
    async analyzeSelfie(photoUrl, tenantPrefix) {
        const bytes = await loadSelfieBytes(photoUrl, tenantPrefix);
        const { getServerFaceEngine } =
            await import('@/lib/face/server/engine');
        return getServerFaceEngine().analyzeImageBuffer(bytes, {
            mirror: STORED_SELFIE_IS_MIRRORED,
        });
    },
};
