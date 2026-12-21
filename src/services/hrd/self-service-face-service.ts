import type { FaceCheckStatus, PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { FACE_MATCH_THRESHOLD, FACE_MODEL_VERSION } from '@/lib/face/constants';
import { cosineSimilarity } from '@/lib/face/embedding';
import { parseKioskFaceInput } from '@/lib/face/face-input';
import { invalidateCachedGallery } from '@/lib/face/gallery-cache';
import { getFaceTenantKey, pruneOldEmbeddings } from './kiosk-face-service';

export const FACE_VERIFY_SELF_SERVICE_SETTING_KEY =
    'attendance.faceVerifySelfServiceEnabled';

const MODULE = 'SelfServiceFace';

export function isFaceVerifySelfServiceEnabled(
    settings: Record<string, string | null | undefined>,
): boolean {
    return settings[FACE_VERIFY_SELF_SERVICE_SETTING_KEY] === 'true';
}

/** Hasil pembacaan wajah dari klien yang sudah divalidasi. */
export type ParsedSelfServiceFace =
    | { kind: 'reading'; embedding: number[]; quality: number }
    | { kind: 'noFace' }
    | { kind: 'missing' };

/**
 * Bentuk dari klien: {embedding, quality} | {noFace:true} | undefined.
 * Apa pun yang lain (rusak, norma salah, tipe aneh) dianggap tidak ada:
 * data klien tidak dipercaya dan absen tidak boleh gagal karenanya.
 */
export function parseSelfServiceFace(input: unknown): ParsedSelfServiceFace {
    if (typeof input !== 'object' || input === null) return { kind: 'missing' };
    if ((input as { noFace?: unknown }).noFace === true) {
        return { kind: 'noFace' };
    }
    const parsed = parseKioskFaceInput(input);
    if (!parsed.ok) return { kind: 'missing' };
    return {
        kind: 'reading',
        embedding: parsed.value.embedding,
        quality: parsed.value.quality,
    };
}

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
    face: ParsedSelfServiceFace,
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

export type FaceCheckDirection = 'in' | 'out';

export interface SelfServiceFaceCheckParams {
    direction: FaceCheckDirection;
    /** Dari hasil clock-in/out terverifikasi sesi, bukan dari klien. */
    record: { id: string; employeeId: string };
    /** URL selfie yang tersimpan di record (sudah di-trim service); null = tidak ada foto. */
    photoUrl: string | null;
    face: unknown;
}

function statusColumns(
    direction: FaceCheckDirection,
    outcome: FaceCheckOutcome,
) {
    return direction === 'in'
        ? { clockInFaceStatus: outcome.status, clockInFaceScore: outcome.score }
        : {
              clockOutFaceStatus: outcome.status,
              clockOutFaceScore: outcome.score,
          };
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

async function saveReference(
    db: PrismaClient,
    employeeId: string,
    sourcePhotoUrl: string,
    face: Extract<ParsedSelfServiceFace, { kind: 'reading' }>,
): Promise<void> {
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
    invalidateCachedGallery(getFaceTenantKey());
}

/**
 * Cocokkan wajah selfie dengan referensi karyawan, simpan status+skor di
 * record absen, dan (hanya bila MATCH) simpan embedding sebagai referensi baru.
 * Melempar bila DB gagal; pemanggil memakai runSelfServiceFaceCheck.
 */
export async function recordSelfServiceFaceCheck(
    db: PrismaClient,
    { direction, record, photoUrl, face }: SelfServiceFaceCheckParams,
): Promise<FaceCheckOutcome> {
    const parsed = parseSelfServiceFace(face);
    const references =
        parsed.kind === 'reading'
            ? await loadReferences(db, record.employeeId)
            : [];
    const outcome = decideFaceCheck(parsed, references);

    await db.attendanceRecord.update({
        where: { id: record.id },
        data: statusColumns(direction, outcome),
    });
    if (outcome.status === 'MATCH' && parsed.kind === 'reading' && photoUrl) {
        await saveReference(db, record.employeeId, photoUrl, parsed);
    }
    return outcome;
}

/**
 * Titik masuk dari action absen: setelah absen SUKSES. Flag mati = tidak
 * menyentuh apa pun. Clock-out tanpa foto tidak diperiksa (kolom tetap null).
 * Tidak pernah melempar; hanya nama/kode error yang dicatat karena pesan
 * validasi Prisma dapat memuat argumen (embedding).
 */
export async function runSelfServiceFaceCheck(
    db: PrismaClient,
    settings: Record<string, string | null | undefined>,
    params: SelfServiceFaceCheckParams,
): Promise<void> {
    if (!isFaceVerifySelfServiceEnabled(settings)) return;
    if (params.direction === 'out' && !params.photoUrl) return;
    try {
        await recordSelfServiceFaceCheck(db, params);
    } catch (error) {
        logger.error('Self-service face check failed', {
            module: MODULE,
            direction: params.direction,
            recordId: params.record.id,
            errorName: error instanceof Error ? error.name : 'UnknownError',
            errorCode: (error as { code?: unknown } | null)?.code ?? null,
        });
    }
}
