import {
    FACE_BACKFILL_MAX_BATCH_ITEMS,
    STORED_SELFIE_IS_MIRRORED,
} from '@/lib/face/constants';
import type {
    FaceBackfillItem,
    FaceBackfillListing,
    FaceBackfillSummary,
} from '@/lib/face/backfill-types';
import type { FaceEngine } from '@/lib/face/browser/face-engine';

type ActionResult<T> =
    | { success: true; data: T }
    | { success: false; error: string };

export interface BackfillDeps {
    listCandidates: () => Promise<ActionResult<FaceBackfillListing>>;
    saveBatch: (
        items: FaceBackfillItem[],
    ) => Promise<ActionResult<FaceBackfillSummary>>;
    createEngine: () => Promise<FaceEngine>;
    loadImage: (url: string) => Promise<ImageBitmap>;
}

export interface BackfillReport {
    /** Embedding yang tersimpan di server. */
    saved: number;
    /** URL yang ternyata sudah punya embedding. */
    alreadySaved: number;
    /** Ditolak server: wajah tidak cocok dengan mayoritas wajah karyawan itu. */
    rejectedInconsistent: number;
    /** Ditolak server: pasangan foto-karyawan / data rusak. */
    rejectedInvalid: number;
    /** Browser: bukan tepat satu wajah di foto. */
    noFace: number;
    /** Browser: foto gagal dimuat atau dianalisis. */
    failedPhotos: number;
    /** Embedding yang tidak sampai tersimpan karena permintaan simpan gagal. */
    saveFailed: number;
}

export const EMPTY_BACKFILL_REPORT: BackfillReport = {
    saved: 0,
    alreadySaved: 0,
    rejectedInconsistent: 0,
    rejectedInvalid: 0,
    noFace: 0,
    failedPhotos: 0,
    saveFailed: 0,
};

export interface BackfillProgress {
    processed: number;
    total: number;
    report: BackfillReport;
}

export interface BackfillOutcome extends BackfillProgress {
    isPartial: boolean;
    /** Pesan galat simpan pertama (bila ada), untuk ditampilkan. */
    saveError: string | null;
    isCancelled: boolean;
}

export interface BackfillRunOptions {
    onProgress: (progress: BackfillProgress) => void;
    isCancelled: () => boolean;
}

/** Galat yang pesannya aman ditampilkan ke HRD. */
export class BackfillError extends Error {}

const ENGINE_FAILED_MESSAGE =
    'Model wajah gagal dimuat. Muat ulang halaman ini lalu coba lagi.';

function addToReport(
    report: BackfillReport,
    patch: Partial<BackfillReport>,
): BackfillReport {
    return {
        saved: report.saved + (patch.saved ?? 0),
        alreadySaved: report.alreadySaved + (patch.alreadySaved ?? 0),
        rejectedInconsistent:
            report.rejectedInconsistent + (patch.rejectedInconsistent ?? 0),
        rejectedInvalid: report.rejectedInvalid + (patch.rejectedInvalid ?? 0),
        noFace: report.noFace + (patch.noFace ?? 0),
        failedPhotos: report.failedPhotos + (patch.failedPhotos ?? 0),
        saveFailed: report.saveFailed + (patch.saveFailed ?? 0),
    };
}

type PhotoOutcome =
    | { kind: 'item'; item: FaceBackfillItem }
    | { kind: 'noFace' }
    | { kind: 'failed' };

async function analyzePhoto(
    deps: BackfillDeps,
    engine: FaceEngine,
    employeeId: string,
    photoUrl: string,
): Promise<PhotoOutcome> {
    let bitmap: ImageBitmap;
    try {
        bitmap = await deps.loadImage(photoUrl);
    } catch {
        return { kind: 'failed' };
    }
    try {
        const reading = await engine.analyzeImage(bitmap, {
            mirror: STORED_SELFIE_IS_MIRRORED,
        });
        // Hanya bila tepat satu wajah, supaya wajah orang lain di belakang
        // tidak tersimpan atas nama karyawan ini.
        if (!reading || reading.faceCount !== 1) return { kind: 'noFace' };
        return {
            kind: 'item',
            item: {
                employeeId,
                photoUrl,
                embedding: reading.embedding,
                quality: reading.quality,
            },
        };
    } catch {
        return { kind: 'failed' };
    } finally {
        bitmap.close?.();
    }
}

interface SaveResult {
    report: BackfillReport;
    error: string | null;
}

async function flushBatch(
    deps: BackfillDeps,
    report: BackfillReport,
    items: readonly FaceBackfillItem[],
): Promise<SaveResult> {
    if (items.length === 0) return { report, error: null };
    try {
        const response = await deps.saveBatch([...items]);
        if (!response.success) {
            return {
                report: addToReport(report, { saveFailed: items.length }),
                error: response.error,
            };
        }
        return { report: addToReport(report, response.data), error: null };
    } catch {
        return {
            report: addToReport(report, { saveFailed: items.length }),
            error: 'Gagal menghubungi server',
        };
    }
}

async function loadEngine(deps: BackfillDeps): Promise<FaceEngine> {
    try {
        return await deps.createEngine();
    } catch {
        throw new BackfillError(ENGINE_FAILED_MESSAGE);
    }
}

/**
 * Jalankan bangun referensi: ambil kandidat, hitung embedding tiap foto di
 * browser, kirim per batch (satu karyawan tidak dipecah antar batch). Galat
 * per foto atau per batch tidak menghentikan proses; hanya gagal ambil
 * kandidat atau gagal memuat model yang melempar BackfillError.
 */
export async function runFaceBackfill(
    deps: BackfillDeps,
    { onProgress, isCancelled }: BackfillRunOptions,
): Promise<BackfillOutcome> {
    const listing = await deps.listCandidates();
    if (!listing.success) throw new BackfillError(listing.error);
    const { candidates, photoCount: total, isPartial } = listing.data;

    let report = EMPTY_BACKFILL_REPORT;
    let processed = 0;
    let saveError: string | null = null;
    let pending: FaceBackfillItem[] = [];
    const finish = (): BackfillOutcome => ({
        processed,
        total,
        report,
        isPartial,
        saveError,
        isCancelled: isCancelled(),
    });
    if (total === 0) return finish();

    const engine = await loadEngine(deps);
    const flush = async () => {
        const result = await flushBatch(deps, report, pending);
        report = result.report;
        saveError = saveError ?? result.error;
        pending = [];
    };
    try {
        for (const candidate of candidates) {
            if (isCancelled()) break;
            const employeeItems: FaceBackfillItem[] = [];
            for (const photoUrl of candidate.photoUrls) {
                const outcome = await analyzePhoto(
                    deps,
                    engine,
                    candidate.employeeId,
                    photoUrl,
                );
                if (outcome.kind === 'item') employeeItems.push(outcome.item);
                else if (outcome.kind === 'noFace') {
                    report = addToReport(report, { noFace: 1 });
                } else report = addToReport(report, { failedPhotos: 1 });
                processed += 1;
                onProgress({ processed, total, report });
            }
            if (
                pending.length + employeeItems.length >
                FACE_BACKFILL_MAX_BATCH_ITEMS
            ) {
                await flush();
            }
            pending = [...pending, ...employeeItems];
        }
        await flush();
    } finally {
        await engine.dispose().catch(() => undefined);
    }
    onProgress({ processed, total, report });
    return finish();
}
