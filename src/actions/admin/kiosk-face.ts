'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma as db } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import { rateLimit } from '@/lib/api/rate-limit';
import { getClientIp } from '@/lib/hrd/kiosk-guard';
import {
    FACE_SUGGEST_RATE_LIMIT,
    FACE_SUGGEST_RATE_WINDOW_MS,
} from '@/lib/face/constants';
import { validateEmbedding } from '@/lib/face/embedding';
import type { FaceSuggestion } from '@/lib/face/matcher';
import { readAttendanceSettings } from '@/services/hrd/attendance-settings-reader';
import {
    getFaceTenantKey,
    isFaceSuggestEnabled,
    suggestEmployeesByFace,
} from '@/services/hrd/kiosk-face-service';

const MODULE = 'KioskFaceActions';

/**
 * Kiosk memakai flag ini untuk memuat model wajah. Rute kiosk tidak
 * terautentikasi, jadi hanya boolean yang keluar. Bila tidak terbaca, fitur
 * dianggap mati supaya UI lama tetap utuh.
 */
export const getKioskFaceSuggestEnabled = withTenant(
    async function getKioskFaceSuggestEnabled() {
        try {
            const settings = await readAttendanceSettings(db);
            return { success: true, data: isFaceSuggestEnabled(settings) };
        } catch (error) {
            logger.error('Read kiosk face suggest flag failed', {
                error,
                module: MODULE,
            });
            return { success: true, data: false };
        }
    },
);

/**
 * Saran nama dari embedding wajah (maks. 3). Wajah hanya saran: PIN dan
 * clock-in tidak berubah. Embedding tidak dikirim balik; gagal internal
 * dikembalikan sebagai daftar kosong (fail-open).
 */
export const suggestKioskFaces = withTenant(async function suggestKioskFaces(
    embedding: number[],
): Promise<
    | { success: true; data: FaceSuggestion[] }
    | { success: false; error: string }
> {
    try {
        const ip = await getClientIp();
        const { success: isAllowed } = rateLimit(
            `kiosk-face:${ip}`,
            FACE_SUGGEST_RATE_LIMIT,
            FACE_SUGGEST_RATE_WINDOW_MS,
        );
        if (!isAllowed) {
            return { success: false, error: 'Terlalu banyak permintaan' };
        }

        const parsed = validateEmbedding(embedding);
        if (!parsed.ok) return { success: false, error: parsed.error };

        const settings = await readAttendanceSettings(db);
        if (!isFaceSuggestEnabled(settings)) return { success: true, data: [] };

        const data = await suggestEmployeesByFace(
            db,
            getFaceTenantKey(),
            parsed.embedding,
        );
        return { success: true, data };
    } catch (error) {
        logger.error('Suggest kiosk faces failed', { error, module: MODULE });
        return { success: true, data: [] };
    }
});
