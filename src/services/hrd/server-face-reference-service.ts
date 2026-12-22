/**
 * Referensi wajah dibangun di server: selfie dibaca langsung dari R2, dianalisis
 * mesin server, lalu disimpan lewat jalur verifikasi/konsistensi yang sama
 * dengan backfill (saveFaceBackfillBatch). Semua konteks tenant (db, kunci cache,
 * prefix R2) dioper eksplisit supaya job lepas tidak bergantung pada ALS.
 */
import type { PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { ValidationError } from '@/lib/errors/errors';
import {
    FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE,
    FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import type { FaceReading } from '@/lib/face/browser/face-engine';
import type {
    BackfillChunkResult,
    BackfillCursor,
    FaceBackfillCandidate,
    FaceBackfillItem,
    ServerBackfillReport,
} from '@/lib/face/backfill-types';
import { isDominantFace } from '@/lib/face/dominance';
import { isValidAttendancePhotoUrl } from '@/lib/media/attendance-photo-url';
import {
    compareCandidates,
    listFaceBackfillCandidates,
    saveFaceBackfillBatch,
} from './face-reference-backfill-service';

const MODULE = 'ServerFaceReference';

/** Foto per panggilan halaman HRD (di bawah batas waktu proxy). */
export const FACE_SERVER_CHUNK_MAX_PHOTOS = 20;
const MAX_CURSOR_TEXT_LENGTH = 200;

export interface FaceServerDeps {
    /**
     * Baca selfie (milik tenant) lalu analisis di server, sudah memperhitungkan
     * cermin selfie tersimpan. null = tidak ada wajah. Melempar bila gagal.
     */
    analyzeSelfie(
        photoUrl: string,
        tenantPrefix: string,
    ): Promise<FaceReading | null>;
}

/** Konteks tenant yang ditangkap saat action berjalan. */
export interface FaceJobContext {
    db: PrismaClient;
    tenantKey: string;
    tenantPrefix: string;
}

export const EMPTY_SERVER_REPORT: ServerBackfillReport = {
    saved: 0,
    alreadySaved: 0,
    rejectedInconsistent: 0,
    rejectedInvalid: 0,
    noFace: 0,
    failedPhotos: 0,
};

export function describeFaceError(error: unknown) {
    return {
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorCode: (error as { code?: unknown } | null)?.code ?? null,
    };
}

type PhotoOutcome =
    | { kind: 'item'; item: FaceBackfillItem }
    | { kind: 'noFace' }
    | { kind: 'failed' };

/**
 * Foto lama wajib tepat satu wajah, supaya wajah orang lain tidak tersimpan
 * atas nama karyawan ini. Selfie kiosk baru (lolos PIN) memakai aturan yang
 * sama dengan tablet: wajah dominan diterima walau ada orang kecil di belakang.
 */
function isUsableReading(
    reading: FaceReading | null,
    allowDominant: boolean,
): reading is FaceReading {
    if (!reading) return false;
    if (reading.faceCount === 1) return true;
    return allowDominant && isDominantFace(reading);
}

async function analyzePhoto(
    deps: FaceServerDeps,
    ctx: FaceJobContext,
    employeeId: string,
    photoUrl: string,
    allowDominant: boolean,
): Promise<PhotoOutcome> {
    try {
        const reading = await deps.analyzeSelfie(photoUrl, ctx.tenantPrefix);
        if (!isUsableReading(reading, allowDominant)) return { kind: 'noFace' };
        return {
            kind: 'item',
            item: {
                employeeId,
                photoUrl,
                embedding: reading.embedding,
                quality: reading.quality,
            },
        };
    } catch (error) {
        logger.warn('Server face photo analysis failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
        return { kind: 'failed' };
    }
}

interface Analysis {
    items: FaceBackfillItem[];
    noFace: number;
    failedPhotos: number;
}

async function analyzeCandidates(
    deps: FaceServerDeps,
    ctx: FaceJobContext,
    candidates: readonly FaceBackfillCandidate[],
    dominantAllowedUrl?: string,
): Promise<Analysis> {
    const items: FaceBackfillItem[] = [];
    let noFace = 0;
    let failedPhotos = 0;
    for (const candidate of candidates) {
        for (const photoUrl of candidate.photoUrls) {
            const outcome = await analyzePhoto(
                deps,
                ctx,
                candidate.employeeId,
                photoUrl,
                photoUrl === dominantAllowedUrl,
            );
            if (outcome.kind === 'item') items.push(outcome.item);
            else if (outcome.kind === 'noFace') noFace += 1;
            else failedPhotos += 1;
        }
    }
    return { items, noFace, failedPhotos };
}

async function saveAnalysis(
    ctx: FaceJobContext,
    analysis: Analysis,
): Promise<ServerBackfillReport> {
    const summary =
        analysis.items.length === 0
            ? EMPTY_SERVER_REPORT
            : await saveFaceBackfillBatch(
                  ctx.db,
                  ctx.tenantKey,
                  analysis.items,
              );
    return {
        saved: summary.saved,
        alreadySaved: summary.alreadySaved,
        rejectedInconsistent: summary.rejectedInconsistent,
        rejectedInvalid: summary.rejectedInvalid,
        noFace: analysis.noFace,
        failedPhotos: analysis.failedPhotos,
    };
}

export interface BuildEmployeeReferencesParams extends FaceJobContext {
    employeeId: string;
    /** Selfie yang wajib ikut (mis. selfie absen kiosk yang baru). */
    includePhotoUrl?: string;
    /** Selfie yang tidak boleh ikut (mis. yang sedang dicek /my). */
    excludePhotoUrl?: string;
    /** Batas foto yang dianalisis dalam satu panggilan. */
    maxPhotos?: number;
}

async function hasEmbeddingFor(
    db: PrismaClient,
    employeeId: string,
    photoUrl: string,
): Promise<boolean> {
    const row = await db.employeeFaceEmbedding.findFirst({
        where: {
            employeeId,
            sourcePhotoUrl: photoUrl,
            modelVersion: FACE_MODEL_VERSION,
        },
        select: { id: true },
    });
    return row !== null;
}

/**
 * Karyawan dengan referensi sebanyak ini dianggap sudah terbentuk: selfie lama
 * tidak dipindai ulang. Foto tanpa wajah tidak pernah mendapat embedding, jadi
 * tanpa batas ini setiap absen menganalisis ulang foto yang sama. Foto HRD juga
 * membuatnya terbentuk: selfie lama yang ditolak tidak dianalisis ulang.
 */
async function hasEstablishedReferences(
    db: PrismaClient,
    employeeId: string,
): Promise<boolean> {
    const where = { employeeId, modelVersion: FACE_MODEL_VERSION };
    const count = await db.employeeFaceEmbedding.count({ where });
    if (count >= FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY) return true;
    const hrdPhoto = await db.employeeFaceEmbedding.findFirst({
        where: { ...where, source: 'HRD_UPLOAD' },
        select: { id: true },
    });
    return Boolean(hrdPhoto);
}

async function listPendingPhotos(
    params: BuildEmployeeReferencesParams,
): Promise<{ urls: string[]; employeeName: string }> {
    const { db, employeeId, excludePhotoUrl } = params;
    if (await hasEstablishedReferences(db, employeeId)) {
        return { urls: [], employeeName: '' };
    }
    const listing = await listFaceBackfillCandidates(db, {
        employeeId,
        excludePhotoUrl,
    });
    const candidate = listing.candidates[0];
    return {
        urls: candidate?.photoUrls ?? [],
        employeeName: candidate?.employeeName ?? '',
    };
}

/** Selfie yang wajib ikut: valid, bukan yang dikecualikan, dan belum ber-embedding. */
async function resolveIncludedPhoto(
    params: BuildEmployeeReferencesParams,
    knownUrls: readonly string[],
): Promise<string | null> {
    const url = params.includePhotoUrl?.trim();
    if (!url || url === params.excludePhotoUrl) return null;
    if (!isValidAttendancePhotoUrl(url) || knownUrls.includes(url)) return null;
    if (await hasEmbeddingFor(params.db, params.employeeId, url)) return null;
    return url;
}

/**
 * Bangun referensi satu karyawan dari selfie terbarunya yang belum punya
 * embedding (filter sama dengan listFaceBackfillCandidates), lalu simpan lewat
 * jalur verifikasi + konsistensi bersama. Kerja dibatasi `maxPhotos`; bila
 * referensinya sudah terbentuk, hanya selfie `includePhotoUrl` yang dianalisis.
 */
export async function buildEmployeeReferences(
    deps: FaceServerDeps,
    params: BuildEmployeeReferencesParams,
): Promise<ServerBackfillReport> {
    const { employeeId } = params;
    const maxPhotos = params.maxPhotos ?? FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE;
    const { urls: listed, employeeName } = await listPendingPhotos(params);
    const included = await resolveIncludedPhoto(params, listed);
    const photoUrls = [...(included ? [included] : []), ...listed].slice(
        0,
        maxPhotos,
    );
    if (photoUrls.length === 0) return EMPTY_SERVER_REPORT;
    const candidate: FaceBackfillCandidate = {
        employeeId,
        employeeName,
        photoUrls,
    };
    // Selfie baru boleh sudah ada di daftar; aturan dominan tetap berlaku padanya.
    const analysis = await analyzeCandidates(
        deps,
        params,
        [candidate],
        params.includePhotoUrl?.trim(),
    );
    return saveAnalysis(params, analysis);
}

export function parseBackfillCursor(raw: unknown): BackfillCursor | null {
    if (raw === null || raw === undefined) return null;
    const value = raw as Partial<Record<keyof BackfillCursor, unknown>>;
    const isText = (v: unknown): v is string =>
        typeof v === 'string' &&
        v.length > 0 &&
        v.length <= MAX_CURSOR_TEXT_LENGTH;
    if (
        typeof raw !== 'object' ||
        !isText(value.employeeName) ||
        !isText(value.employeeId)
    ) {
        throw new ValidationError('Penanda lanjutan tidak valid');
    }
    return { employeeName: value.employeeName, employeeId: value.employeeId };
}

export interface BackfillChunkParams extends FaceJobContext {
    cursor?: BackfillCursor | null;
    maxPhotos?: number;
}

function afterCursor(
    candidates: readonly FaceBackfillCandidate[],
    cursor: BackfillCursor | null | undefined,
): FaceBackfillCandidate[] {
    if (!cursor) return [...candidates];
    return candidates.filter((c) => compareCandidates(cursor, c) < 0);
}

/** Karyawan utuh (tidak dipecah) sampai batas foto; selalu minimal satu karyawan. */
function takeChunk(
    pending: readonly FaceBackfillCandidate[],
    maxPhotos: number,
): FaceBackfillCandidate[] {
    const chunk: FaceBackfillCandidate[] = [];
    let photos = 0;
    for (const candidate of pending) {
        const next = photos + candidate.photoUrls.length;
        if (chunk.length > 0 && next > maxPhotos) break;
        chunk.push(candidate);
        photos = next;
    }
    return chunk;
}

const countPhotos = (candidates: readonly FaceBackfillCandidate[]) =>
    candidates.reduce((sum, c) => sum + c.photoUrls.length, 0);

/**
 * Satu langkah halaman HRD: proses beberapa karyawan berikutnya setelah
 * `cursor` (maks ~20 foto) dan laporkan sisa. Kursor wajib: foto tanpa wajah
 * tidak pernah mendapat embedding, jadi tanpa kursor daftar yang sama muncul
 * terus dan pengulangan tidak berakhir.
 */
export async function runServerFaceBackfillChunk(
    deps: FaceServerDeps,
    params: BackfillChunkParams,
): Promise<BackfillChunkResult> {
    const maxPhotos = params.maxPhotos ?? FACE_SERVER_CHUNK_MAX_PHOTOS;
    const listing = await listFaceBackfillCandidates(params.db);
    const pending = afterCursor(listing.candidates, params.cursor);
    const chunk = takeChunk(pending, maxPhotos);
    const rest = pending.slice(chunk.length);
    const analysis = await analyzeCandidates(deps, params, chunk);
    const report = await saveAnalysis(params, analysis);
    const last = chunk[chunk.length - 1];
    const isDone = rest.length === 0;
    return {
        report,
        processedPhotos: countPhotos(chunk),
        remainingPhotos: countPhotos(rest),
        nextCursor:
            isDone || !last
                ? null
                : {
                      employeeName: last.employeeName,
                      employeeId: last.employeeId,
                  },
        isDone,
        isPartial: listing.isPartial,
    };
}
