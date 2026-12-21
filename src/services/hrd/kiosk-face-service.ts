import type { PrismaClient } from '@prisma/client';
import { getTenantIdFromContext } from '@/lib/core/prisma';
import {
    FACE_MAX_EMBEDDINGS_PER_EMPLOYEE,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import {
    invalidateCachedGallery,
    readCachedGallery,
    writeCachedGallery,
} from '@/lib/face/gallery-cache';
import type { KioskFaceInput } from '@/lib/face/face-input';
import { parseKioskFaceInput } from '@/lib/face/face-input';
import {
    rankFaceSuggestions,
    type FaceGalleryEntry,
    type FaceSuggestion,
} from '@/lib/face/matcher';

const MAIN_DB_TENANT_KEY = 'main';

/** Kunci cache galeri: tenant aktif, atau 'main' di luar konteks tenant. */
export function getFaceTenantKey(): string {
    return getTenantIdFromContext() ?? MAIN_DB_TENANT_KEY;
}

export const FACE_SUGGEST_SETTING_KEY = 'attendance.faceSuggestEnabled';

export function isFaceSuggestEnabled(
    settings: Record<string, string | null>,
): boolean {
    return settings[FACE_SUGGEST_SETTING_KEY] === 'true';
}

/** Muat embedding semua karyawan ACTIVE versi model sekarang (cache per tenant). */
async function loadGallery(
    db: PrismaClient,
    tenantKey: string,
): Promise<readonly FaceGalleryEntry[]> {
    const cached = readCachedGallery(tenantKey);
    if (cached) return cached;

    const rows = await db.employeeFaceEmbedding.findMany({
        where: {
            modelVersion: FACE_MODEL_VERSION,
            employee: { status: 'ACTIVE' },
        },
        select: {
            employeeId: true,
            embedding: true,
            employee: { select: { name: true, code: true } },
        },
    });
    const gallery: FaceGalleryEntry[] = rows.map((row) => ({
        employeeId: row.employeeId,
        name: row.employee.name,
        code: row.employee.code,
        embedding: row.embedding,
    }));
    writeCachedGallery(tenantKey, gallery);
    return gallery;
}

/** Top-3 karyawan yang wajahnya mirip. Embedding tidak pernah ikut keluar. */
export async function suggestEmployeesByFace(
    db: PrismaClient,
    tenantKey: string,
    embedding: readonly number[],
): Promise<FaceSuggestion[]> {
    const gallery = await loadGallery(db, tenantKey);
    return rankFaceSuggestions(embedding, gallery);
}

export interface RecordKioskFaceParams {
    tenantKey: string;
    /** Dari hasil clock-in terverifikasi PIN, bukan dari klien. */
    employeeId: string;
    sourcePhotoUrl: string;
    face: unknown;
}

/**
 * Simpan wajah setelah clock-in sukses: embedding (dipangkas ke N terbaru) dan
 * log akurasi. Melempar bila input tidak valid atau DB gagal; pemanggil wajib
 * menangkapnya supaya absen tidak pernah gagal karena ini.
 */
export async function recordKioskFace(
    db: PrismaClient,
    { tenantKey, employeeId, sourcePhotoUrl, face }: RecordKioskFaceParams,
): Promise<void> {
    const parsed = parseKioskFaceInput(face);
    if (!parsed.ok) throw new RangeError(parsed.error);
    const input: Required<KioskFaceInput> = parsed.value;

    await db.employeeFaceEmbedding.createMany({
        data: [
            {
                employeeId,
                embedding: input.embedding,
                sourcePhotoUrl,
                modelVersion: FACE_MODEL_VERSION,
                quality: input.quality,
            },
        ],
        skipDuplicates: true,
    });
    await pruneOldEmbeddings(db, employeeId);
    await db.kioskFaceSuggestionLog.create({
        data: {
            actualEmployeeId: employeeId,
            suggestedEmployeeId: input.suggestedEmployeeId,
            suggestedScore: input.suggestedScore,
            modelVersion: FACE_MODEL_VERSION,
        },
    });
    invalidateCachedGallery(tenantKey);
}

/** Pangkas embedding karyawan ke FACE_MAX_EMBEDDINGS_PER_EMPLOYEE terbaru (versi model sekarang). */
export async function pruneOldEmbeddings(
    db: PrismaClient,
    employeeId: string,
): Promise<void> {
    const stale = await db.employeeFaceEmbedding.findMany({
        where: { employeeId, modelVersion: FACE_MODEL_VERSION },
        orderBy: { createdAt: 'desc' },
        skip: FACE_MAX_EMBEDDINGS_PER_EMPLOYEE,
        select: { id: true },
    });
    if (stale.length === 0) return;
    await db.employeeFaceEmbedding.deleteMany({
        where: { id: { in: stale.map((row) => row.id) } },
    });
}
