/**
 * Job wajah lepas: dijadwalkan setelah absen sukses, TIDAK ditunggu action, dan
 * menangkap semua galat. Konteks tenant (db, kunci cache, prefix R2) ditangkap
 * eksplisit saat action berjalan; job tidak bergantung pada AsyncLocalStorage.
 * Log hanya memuat nama/kode galat: tanpa embedding, foto, nama karyawan, atau
 * pesan Prisma (dapat memuat argumen).
 */
import type { PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { getTenantDbFromContext, prisma } from '@/lib/core/prisma';
import { getTenantPrefix } from '@/lib/storage/r2';
import { FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE } from '@/lib/face/constants';
import {
    FACE_SUGGEST_SETTING_KEY,
    getFaceTenantKey,
} from './kiosk-face-service';
import { defaultFaceServerDeps } from './server-face-deps';
import {
    buildEmployeeReferences,
    describeFaceError,
    type FaceJobContext,
    type FaceServerDeps,
} from './server-face-reference-service';
import {
    FACE_VERIFY_SELF_SERVICE_SETTING_KEY,
    recordSelfServiceFaceCheck,
    type FaceCheckInput,
} from './self-service-face-service';

const MODULE = 'ServerFaceJob';

type Settings = Record<string, string | null | undefined>;

/** Job jalan bila saran kiosk ATAU cek wajah /my menyala. */
export function isServerFaceJobEnabled(settings: Settings): boolean {
    return (
        settings[FACE_SUGGEST_SETTING_KEY] === 'true' ||
        settings[FACE_VERIFY_SELF_SERVICE_SETTING_KEY] === 'true'
    );
}

/**
 * Tangkap konteks tenant SEKARANG (di dalam action). db = klien tenant dari
 * konteks, atau proxy utama di luar konteks tenant.
 */
export async function captureFaceJobContext(): Promise<FaceJobContext> {
    const db: PrismaClient = getTenantDbFromContext() ?? prisma;
    return {
        db,
        tenantKey: getFaceTenantKey(),
        tenantPrefix: await getTenantPrefix(),
    };
}

/** Jalankan tanpa ditunggu; galat apa pun hanya dicatat (nama/kode). */
export function runDetached(label: string, job: () => Promise<void>): void {
    void (async () => {
        try {
            await job();
        } catch (error) {
            logger.error('Server face job failed', {
                module: MODULE,
                job: label,
                ...describeFaceError(error),
            });
        }
    })();
}

export interface KioskReferenceJob {
    employeeId: string;
    /** Selfie clock-in yang baru (nilai record, bukan kiriman klien). */
    photoUrl: string | null;
}

export function scheduleKioskReferenceBuild(
    ctx: FaceJobContext,
    { employeeId, photoUrl }: KioskReferenceJob,
    deps: FaceServerDeps = defaultFaceServerDeps,
): void {
    runDetached('kiosk-reference-build', async () => {
        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId,
            includePhotoUrl: photoUrl ?? undefined,
            maxPhotos: FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE,
        });
    });
}

export interface SelfServiceCheckJob {
    record: { id: string; employeeId: string };
    photoUrl: string;
}

/** tepat satu wajah -> bacaan; tanpa/lebih dari satu wajah -> NO_FACE; gagal -> NOT_CHECKED. */
async function readCurrentSelfie(
    deps: FaceServerDeps,
    ctx: FaceJobContext,
    photoUrl: string,
): Promise<FaceCheckInput> {
    try {
        const reading = await deps.analyzeSelfie(photoUrl, ctx.tenantPrefix);
        if (!reading || reading.faceCount !== 1) return { kind: 'noFace' };
        return {
            kind: 'reading',
            embedding: reading.embedding,
            quality: reading.quality,
        };
    } catch (error) {
        logger.warn('Server face selfie read failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
        return { kind: 'missing' };
    }
}

async function buildReferencesBeforeCheck(
    deps: FaceServerDeps,
    ctx: FaceJobContext,
    { record, photoUrl }: SelfServiceCheckJob,
): Promise<void> {
    try {
        await buildEmployeeReferences(deps, {
            ...ctx,
            employeeId: record.employeeId,
            excludePhotoUrl: photoUrl,
        });
    } catch (error) {
        // Referensi gagal dibangun tidak menghalangi cek selfie ini.
        logger.warn('Server face reference build failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
    }
}

/**
 * Cek wajah /my di server: referensi dari selfie lama (tanpa selfie sekarang),
 * baca selfie sekarang, putuskan status, tulis status+skor, dan simpan sebagai
 * referensi hanya bila MATCH (aturan recordSelfServiceFaceCheck).
 */
export async function runSelfServiceServerCheck(
    deps: FaceServerDeps,
    ctx: FaceJobContext,
    job: SelfServiceCheckJob,
): Promise<void> {
    await buildReferencesBeforeCheck(deps, ctx, job);
    const face = await readCurrentSelfie(deps, ctx, job.photoUrl);
    await recordSelfServiceFaceCheck(ctx.db, {
        tenantKey: ctx.tenantKey,
        record: job.record,
        photoUrl: job.photoUrl,
        face,
    });
}

export function scheduleSelfServiceFaceCheck(
    ctx: FaceJobContext,
    job: SelfServiceCheckJob,
    deps: FaceServerDeps = defaultFaceServerDeps,
): void {
    runDetached('self-service-face-check', () =>
        runSelfServiceServerCheck(deps, ctx, job),
    );
}
