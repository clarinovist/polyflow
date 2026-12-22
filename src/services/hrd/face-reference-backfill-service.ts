import type { Prisma, PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import {
    FACE_BACKFILL_MAX_BATCH_ITEMS,
    FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE,
    FACE_BACKFILL_MAX_TOTAL_PHOTOS,
    FACE_BACKFILL_SCAN_LIMIT,
    FACE_MODEL_VERSION,
} from '@/lib/face/constants';
import type {
    FaceBackfillCandidate,
    FaceBackfillItem,
    FaceBackfillListing,
    FaceBackfillSummary,
} from '@/lib/face/backfill-types';
import {
    isAcceptedByHrdReferences,
    selectConsistentEmbeddings,
} from '@/lib/face/consistency';
import { validateEmbedding } from '@/lib/face/embedding';
import { invalidateCachedGallery } from '@/lib/face/gallery-cache';
import { isValidAttendancePhotoUrl } from '@/lib/media/attendance-photo-url';
import { pruneOldEmbeddings } from './kiosk-face-service';

const MODULE = 'FaceReferenceBackfill';
const SELFIE_SOURCES = ['KIOSK', 'SELF_SERVICE'] as const;
const PHOTO_URL_PREFIX = '/api/images/';
/** Selfie /my yang dinilai bukan wajah karyawannya tidak boleh jadi referensi. */
const FACE_STATUS_MISMATCH = 'MISMATCH';
const SAVE_FAILED_MESSAGE = 'Gagal menyimpan data wajah. Coba lagi.';

/** Kunci pasangan (karyawan, foto); tab tidak muncul di ID maupun URL valid. */
const pairKey = (employeeId: string, photoUrl: string) =>
    `${employeeId}\t${photoUrl}`;

interface ScannedRecord {
    employeeId: string;
    clockInPhotoUrl: string | null;
    employee: { name: string };
}

function groupLatestPhotos(
    records: readonly ScannedRecord[],
    excludePhotoUrl?: string,
): Map<string, FaceBackfillCandidate> {
    const byEmployee = new Map<string, FaceBackfillCandidate>();
    for (const record of records) {
        const url = record.clockInPhotoUrl?.trim();
        if (!url || !isValidAttendancePhotoUrl(url)) continue;
        if (url === excludePhotoUrl) continue;
        const entry = byEmployee.get(record.employeeId) ?? {
            employeeId: record.employeeId,
            employeeName: record.employee.name,
            photoUrls: [],
        };
        if (
            entry.photoUrls.length < FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE &&
            !entry.photoUrls.includes(url)
        ) {
            byEmployee.set(record.employeeId, {
                ...entry,
                photoUrls: [...entry.photoUrls, url],
            });
        }
    }
    return byEmployee;
}

async function loadExistingPhotoKeys(
    db: PrismaClient,
    employeeIds: readonly string[],
): Promise<Set<string>> {
    if (employeeIds.length === 0) return new Set();
    const rows = await db.employeeFaceEmbedding.findMany({
        where: {
            modelVersion: FACE_MODEL_VERSION,
            employeeId: { in: [...employeeIds] },
        },
        select: { employeeId: true, sourcePhotoUrl: true },
    });
    return new Set(rows.map((r) => pairKey(r.employeeId, r.sourcePhotoUrl)));
}

function capTotalPhotos(candidates: readonly FaceBackfillCandidate[]) {
    const kept: FaceBackfillCandidate[] = [];
    let photoCount = 0;
    for (const candidate of candidates) {
        if (
            photoCount + candidate.photoUrls.length >
            FACE_BACKFILL_MAX_TOTAL_PHOTOS
        ) {
            return { kept, photoCount, isCapped: true };
        }
        kept.push(candidate);
        photoCount += candidate.photoUrls.length;
    }
    return { kept, photoCount, isCapped: false };
}

export interface ListCandidatesOptions {
    /** Batasi ke satu karyawan (job per karyawan setelah absen). */
    employeeId?: string;
    /** Foto yang tidak boleh ikut (mis. selfie yang sedang dicek /my). */
    excludePhotoUrl?: string;
}

/** Urutan tetap: nama, lalu ID sebagai pemutus seri (dasar kursor chunk HRD). */
export function compareCandidates(
    a: Pick<FaceBackfillCandidate, 'employeeName' | 'employeeId'>,
    b: Pick<FaceBackfillCandidate, 'employeeName' | 'employeeId'>,
): number {
    return (
        a.employeeName.localeCompare(b.employeeName, 'id') ||
        a.employeeId.localeCompare(b.employeeId)
    );
}

/**
 * Selfie lama yang belum punya embedding: maks 10 terbaru per karyawan ACTIVE
 * (KIOSK + SELF_SERVICE, PRESENT), dua query datar. Sepuluh terbaru dipilih
 * DULU, baru yang sudah punya embedding dibuang, supaya jalan ulang kosong.
 */
export async function listFaceBackfillCandidates(
    db: PrismaClient,
    { employeeId, excludePhotoUrl }: ListCandidatesOptions = {},
): Promise<FaceBackfillListing> {
    const records = await db.attendanceRecord.findMany({
        where: {
            ...(employeeId ? { employeeId } : {}),
            status: 'PRESENT',
            source: { in: [...SELFIE_SOURCES] },
            clockInAt: { not: null },
            clockInPhotoUrl: { startsWith: PHOTO_URL_PREFIX },
            // Null-aman: `not` saja membuang baris berstatus NULL (selfie kiosk
            // dan yang diambil saat cek wajah /my mati) di Postgres.
            OR: [
                { clockInFaceStatus: null },
                { clockInFaceStatus: { not: FACE_STATUS_MISMATCH } },
            ],
            employee: { status: 'ACTIVE' },
        },
        orderBy: { clockInAt: 'desc' },
        take: FACE_BACKFILL_SCAN_LIMIT,
        select: {
            employeeId: true,
            clockInPhotoUrl: true,
            employee: { select: { name: true } },
        },
    });
    const latest = groupLatestPhotos(records, excludePhotoUrl);
    const existing = await loadExistingPhotoKeys(db, [...latest.keys()]);

    const pending = [...latest.values()]
        .map((entry) => ({
            ...entry,
            photoUrls: entry.photoUrls.filter(
                (url) => !existing.has(pairKey(entry.employeeId, url)),
            ),
        }))
        .filter((entry) => entry.photoUrls.length > 0)
        .sort(compareCandidates);

    const { kept, photoCount, isCapped } = capTotalPhotos(pending);
    return {
        candidates: kept,
        employeeCount: kept.length,
        photoCount,
        isPartial: isCapped || records.length >= FACE_BACKFILL_SCAN_LIMIT,
    };
}

const isFiniteInRange = (value: unknown, min: number, max: number) =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max;

/** Bentuk satu item dari klien; null bila rusak (klien tidak dipercaya). */
export function parseFaceBackfillItem(raw: unknown): FaceBackfillItem | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const item = raw as Record<string, unknown>;
    if (typeof item.employeeId !== 'string' || !item.employeeId) return null;
    if (typeof item.photoUrl !== 'string') return null;
    const photoUrl = item.photoUrl.trim();
    if (!isValidAttendancePhotoUrl(photoUrl)) return null;
    const embedding = validateEmbedding(item.embedding);
    if (!embedding.ok) return null;
    if (!isFiniteInRange(item.quality, 0, 1)) return null;
    return {
        employeeId: item.employeeId,
        photoUrl,
        embedding: embedding.embedding,
        quality: item.quality as number,
    };
}

/** Pasangan (karyawan, foto) yang benar ada di absen karyawan ACTIVE -> waktu foto. */
async function loadVerifiedPhotoTimes(
    db: PrismaClient,
    items: readonly FaceBackfillItem[],
): Promise<Map<string, Date>> {
    const urls = [...new Set(items.map((i) => i.photoUrl))];
    const employeeIds = [...new Set(items.map((i) => i.employeeId))];
    const rows = await db.attendanceRecord.findMany({
        where: {
            employeeId: { in: employeeIds },
            employee: { status: 'ACTIVE' },
            OR: [
                { clockInPhotoUrl: { in: urls } },
                { clockOutPhotoUrl: { in: urls } },
            ],
        },
        select: {
            employeeId: true,
            clockInPhotoUrl: true,
            clockOutPhotoUrl: true,
            clockInAt: true,
            clockOutAt: true,
            createdAt: true,
        },
    });
    const times = new Map<string, Date>();
    for (const row of rows) {
        if (row.clockInPhotoUrl) {
            times.set(
                pairKey(row.employeeId, row.clockInPhotoUrl),
                row.clockInAt ?? row.createdAt,
            );
        }
        if (row.clockOutPhotoUrl) {
            times.set(
                pairKey(row.employeeId, row.clockOutPhotoUrl),
                row.clockOutAt ?? row.createdAt,
            );
        }
    }
    return times;
}

interface VerifiedItem extends FaceBackfillItem {
    photoTakenAt: Date;
}

interface Verification {
    verified: VerifiedItem[];
    invalid: number;
}

/** Buang pasangan palsu dan duplikat dalam batch yang sama. */
function verifyItems(
    items: readonly FaceBackfillItem[],
    times: ReadonlyMap<string, Date>,
): Verification {
    const seen = new Set<string>();
    const verified: VerifiedItem[] = [];
    let invalid = 0;
    for (const item of items) {
        const key = pairKey(item.employeeId, item.photoUrl);
        const photoTakenAt = times.get(key);
        if (!photoTakenAt || seen.has(key)) {
            invalid += 1;
            continue;
        }
        seen.add(key);
        verified.push({ ...item, photoTakenAt });
    }
    return { verified, invalid };
}

function groupByEmployee(items: readonly VerifiedItem[]) {
    const groups = new Map<string, VerifiedItem[]>();
    for (const item of items) {
        groups.set(item.employeeId, [
            ...(groups.get(item.employeeId) ?? []),
            item,
        ]);
    }
    return groups;
}

interface ExistingReferences {
    embeddings: Map<string, number[][]>;
    /** Subset embeddings dari foto unggahan HRD. */
    hrdEmbeddings: Map<string, number[][]>;
    photoKeys: Set<string>;
}

function embeddingsByEmployee(
    rows: readonly { employeeId: string; embedding: number[] }[],
): Map<string, number[][]> {
    const byEmployee = new Map<string, number[][]>();
    for (const row of rows) {
        byEmployee.set(row.employeeId, [
            ...(byEmployee.get(row.employeeId) ?? []),
            row.embedding,
        ]);
    }
    return byEmployee;
}

async function loadExistingReferences(
    db: PrismaClient,
    employeeIds: readonly string[],
): Promise<ExistingReferences> {
    const rows = await db.employeeFaceEmbedding.findMany({
        where: {
            modelVersion: FACE_MODEL_VERSION,
            employeeId: { in: [...employeeIds] },
        },
        select: {
            employeeId: true,
            sourcePhotoUrl: true,
            embedding: true,
            source: true,
        },
    });
    return {
        embeddings: embeddingsByEmployee(rows),
        hrdEmbeddings: embeddingsByEmployee(
            rows.filter((r) => r.source === 'HRD_UPLOAD'),
        ),
        photoKeys: new Set(
            rows.map((r) => pairKey(r.employeeId, r.sourcePhotoUrl)),
        ),
    };
}

interface Selection {
    toSave: VerifiedItem[];
    alreadySaved: number;
    rejectedInconsistent: number;
}

/** Ada foto HRD: cocokkan ke foto itu. Tanpa foto HRD: saringan konsistensi. */
function decideFresh(
    employeeId: string,
    fresh: readonly VerifiedItem[],
    existing: ExistingReferences,
): boolean[] {
    const hrd = existing.hrdEmbeddings.get(employeeId) ?? [];
    if (hrd.length > 0) {
        return fresh.map((item) =>
            isAcceptedByHrdReferences(item.embedding, hrd),
        );
    }
    return selectConsistentEmbeddings(
        existing.embeddings.get(employeeId) ?? [],
        fresh.map((item) => item.embedding),
    );
}

function selectPerEmployee(
    groups: ReadonlyMap<string, VerifiedItem[]>,
    existing: ExistingReferences,
): Selection {
    const toSave: VerifiedItem[] = [];
    let alreadySaved = 0;
    let rejectedInconsistent = 0;
    for (const [employeeId, items] of groups) {
        const fresh = items.filter(
            (item) =>
                !existing.photoKeys.has(pairKey(employeeId, item.photoUrl)),
        );
        alreadySaved += items.length - fresh.length;
        const decisions = decideFresh(employeeId, fresh, existing);
        fresh.forEach((item, index) => {
            if (decisions[index]) toSave.push(item);
            else rejectedInconsistent += 1;
        });
    }
    return { toSave, alreadySaved, rejectedInconsistent };
}

async function persistReferences(
    db: PrismaClient,
    tenantKey: string,
    toSave: readonly VerifiedItem[],
): Promise<number> {
    if (toSave.length === 0) return 0;
    const result = await db.employeeFaceEmbedding.createMany({
        data: toSave.map(
            (item): Prisma.EmployeeFaceEmbeddingCreateManyInput => ({
                employeeId: item.employeeId,
                embedding: item.embedding,
                sourcePhotoUrl: item.photoUrl,
                modelVersion: FACE_MODEL_VERSION,
                quality: item.quality,
                // Waktu foto (dari record server), supaya "10 terbaru" berarti
                // foto terbaru dan referensi kiosk yang baru tidak terdorong keluar.
                createdAt: item.photoTakenAt,
            }),
        ),
        skipDuplicates: true,
    });
    for (const employeeId of new Set(toSave.map((i) => i.employeeId))) {
        await pruneOldEmbeddings(db, employeeId);
    }
    if (result.count > 0) invalidateCachedGallery(tenantKey);
    return result.count;
}

function assertBatchShape(rawItems: unknown): unknown[] {
    if (!Array.isArray(rawItems)) {
        throw new ValidationError('Data wajah tidak valid');
    }
    if (rawItems.length > FACE_BACKFILL_MAX_BATCH_ITEMS) {
        throw new ValidationError(
            `Terlalu banyak foto sekaligus (maks ${FACE_BACKFILL_MAX_BATCH_ITEMS})`,
        );
    }
    return rawItems;
}

/**
 * Simpan satu batch embedding (dihitung mesin server). Pasangan (karyawan,
 * foto) tetap diverifikasi ke AttendanceRecord, embedding dan kualitas
 * divalidasi, lalu disaring konsistensi per karyawan. `tenantKey` eksplisit
 * (bukan dari konteks) supaya job lepas tetap mengosongkan cache tenant yang
 * benar. Embedding tidak pernah dicatat di log; galat DB diganti pesan umum
 * (pesan Prisma dapat memuat argumen).
 */
export async function saveFaceBackfillBatch(
    db: PrismaClient,
    tenantKey: string,
    rawItems: unknown,
): Promise<FaceBackfillSummary> {
    const rawList = assertBatchShape(rawItems);
    const parsed = rawList
        .map(parseFaceBackfillItem)
        .filter((item): item is FaceBackfillItem => item !== null);
    const malformed = rawList.length - parsed.length;
    if (parsed.length === 0) {
        return emptySummary({ rejectedInvalid: malformed });
    }
    try {
        const times = await loadVerifiedPhotoTimes(db, parsed);
        const { verified, invalid } = verifyItems(parsed, times);
        const groups = groupByEmployee(verified);
        const existing = await loadExistingReferences(db, [...groups.keys()]);
        const selection = selectPerEmployee(groups, existing);
        const saved = await persistReferences(db, tenantKey, selection.toSave);
        return {
            saved,
            alreadySaved: selection.alreadySaved,
            rejectedInconsistent: selection.rejectedInconsistent,
            rejectedInvalid: malformed + invalid,
        };
    } catch (error) {
        logger.error('Face reference backfill batch failed', {
            module: MODULE,
            errorName: error instanceof Error ? error.name : 'UnknownError',
            errorCode: (error as { code?: unknown } | null)?.code ?? null,
        });
        throw new BusinessRuleError(SAVE_FAILED_MESSAGE);
    }
}

function emptySummary(
    overrides: Partial<FaceBackfillSummary> = {},
): FaceBackfillSummary {
    return {
        saved: 0,
        alreadySaved: 0,
        rejectedInconsistent: 0,
        rejectedInvalid: 0,
        ...overrides,
    };
}
