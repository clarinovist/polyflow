import type { FaceCheckStatus, PrismaClient } from '@prisma/client';
import { isAcceptedByHrdReferences } from '@/lib/face/consistency';
import { FACE_MATCH_THRESHOLD, FACE_MODEL_VERSION } from '@/lib/face/constants';
import { cosineSimilarity } from '@/lib/face/embedding';
import { invalidateCachedGallery } from '@/lib/face/gallery-cache';
import { pruneOldEmbeddings } from './kiosk-face-service';

export const FACE_VERIFY_SELF_SERVICE_SETTING_KEY =
    'attendance.faceVerifySelfServiceEnabled';

export function isFaceVerifySelfServiceEnabled(
    settings: Record<string, string | null | undefined>,
): boolean {
    return settings[FACE_VERIFY_SELF_SERVICE_SETTING_KEY] === 'true';
}

/** Hasil pembacaan wajah selfie di server (bukan dari klien). */
export type FaceCheckInput =
    | { kind: 'reading'; embedding: number[]; quality: number }
    | { kind: 'noFace' }
    | { kind: 'missing' };

export interface FaceCheckOutcome {
    status: FaceCheckStatus;
    /** Cosine tertinggi terhadap referensi; null bila tidak ada pembanding. */
    score: number | null;
}

function bestSimilarity(
    embedding: readonly number[],
    references: readonly (readonly number[])[],
): number | null {
    let best: number | null = null;
    for (const reference of references) {
        const score = cosineSimilarity(embedding, reference);
        if (!Number.isFinite(score)) continue;
        if (best === null || score > best) best = score;
    }
    return best;
}

/** Penentuan status murni (tanpa DB): ambang cosine inklusif di FACE_MATCH_THRESHOLD. */
export function decideFaceCheck(
    face: FaceCheckInput,
    references: readonly (readonly number[])[],
): FaceCheckOutcome {
    if (face.kind === 'missing') return { status: 'NOT_CHECKED', score: null };
    if (face.kind === 'noFace') return { status: 'NO_FACE', score: null };
    const score = bestSimilarity(face.embedding, references);
    if (score === null) return { status: 'NO_REFERENCE', score: null };
    return {
        status: score >= FACE_MATCH_THRESHOLD ? 'MATCH' : 'MISMATCH',
        score,
    };
}

export interface SelfServiceFaceCheckParams {
    /** Kunci cache galeri tenant, ditangkap eksplisit (job lepas tanpa ALS). */
    tenantKey: string;
    /** Dari hasil clock-in terverifikasi sesi, bukan dari klien. */
    record: { id: string; employeeId: string };
    /** URL selfie yang tersimpan di record; null = tidak ada foto. */
    photoUrl: string | null;
    face: FaceCheckInput;
}

async function loadReferences(
    db: PrismaClient,
    employeeId: string,
): Promise<number[][]> {
    const rows = await db.employeeFaceEmbedding.findMany({
        where: { employeeId, modelVersion: FACE_MODEL_VERSION },
        select: { embedding: true },
    });
    return rows.map((row) => row.embedding);
}

/** Foto HRD dibaca tepat sebelum insert; tanpa foto HRD selalu diterima. */
async function isAllowedByHrdPhotos(
    db: PrismaClient,
    employeeId: string,
    embedding: readonly number[],
): Promise<boolean> {
    const rows = await db.employeeFaceEmbedding.findMany({
        where: {
            employeeId,
            modelVersion: FACE_MODEL_VERSION,
            source: 'HRD_UPLOAD',
        },
        select: { embedding: true },
    });
    return isAcceptedByHrdReferences(
        embedding,
        rows.map((row) => row.embedding),
    );
}

async function saveReference(
    db: PrismaClient,
    tenantKey: string,
    employeeId: string,
    sourcePhotoUrl: string,
    face: Extract<FaceCheckInput, { kind: 'reading' }>,
): Promise<void> {
    if (!(await isAllowedByHrdPhotos(db, employeeId, face.embedding))) return;
    await db.employeeFaceEmbedding.createMany({
        data: [
            {
                employeeId,
                embedding: face.embedding,
                sourcePhotoUrl,
                modelVersion: FACE_MODEL_VERSION,
                quality: face.quality,
            },
        ],
        skipDuplicates: true,
    });
    await pruneOldEmbeddings(db, employeeId);
    invalidateCachedGallery(tenantKey);
}

/**
 * Cocokkan wajah selfie dengan referensi karyawan, simpan status+skor clock-in
 * di record absen, dan (hanya bila MATCH, dan cocok dengan foto HRD bila ada)
 * simpan embedding sebagai referensi baru. Melempar bila DB gagal; pemanggil
 * (job lepas) menangkapnya.
 */
export async function recordSelfServiceFaceCheck(
    db: PrismaClient,
    { tenantKey, record, photoUrl, face }: SelfServiceFaceCheckParams,
): Promise<FaceCheckOutcome> {
    const references =
        face.kind === 'reading'
            ? await loadReferences(db, record.employeeId)
            : [];
    const outcome = decideFaceCheck(face, references);

    await db.attendanceRecord.update({
        where: { id: record.id },
        data: {
            clockInFaceStatus: outcome.status,
            clockInFaceScore: outcome.score,
        },
    });
    if (outcome.status === 'MATCH' && face.kind === 'reading' && photoUrl) {
        await saveReference(db, tenantKey, record.employeeId, photoUrl, face);
    }
    return outcome;
}
