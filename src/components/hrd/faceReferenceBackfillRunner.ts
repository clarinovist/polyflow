import { FACE_BACKFILL_MAX_TOTAL_PHOTOS } from '@/lib/face/constants';
import type {
    BackfillChunkResult,
    BackfillCursor,
    ServerBackfillReport,
} from '@/lib/face/backfill-types';

type ActionResult<T> =
    | { success: true; data: T }
    | { success: false; error: string };

export interface BackfillDeps {
    /** Satu langkah proses di server; kursor null = dari awal. */
    runChunk: (
        cursor: BackfillCursor | null,
    ) => Promise<ActionResult<BackfillChunkResult>>;
}

export type BackfillReport = ServerBackfillReport;

export const EMPTY_BACKFILL_REPORT: BackfillReport = {
    saved: 0,
    alreadySaved: 0,
    rejectedInconsistent: 0,
    rejectedInvalid: 0,
    noFace: 0,
    failedPhotos: 0,
};

export interface BackfillProgress {
    processed: number;
    total: number;
    report: BackfillReport;
}

export interface BackfillOutcome extends BackfillProgress {
    isPartial: boolean;
    /** Pesan galat yang menghentikan proses di tengah jalan (bila ada). */
    error: string | null;
    isCancelled: boolean;
}

export interface BackfillRunOptions {
    onProgress: (progress: BackfillProgress) => void;
    isCancelled: () => boolean;
}

/** Galat yang pesannya aman ditampilkan ke HRD. */
export class BackfillError extends Error {}

const SERVER_UNREACHABLE_MESSAGE = 'Gagal menghubungi server';
/** Setiap langkah memproses minimal satu karyawan; batas ini mencegah putaran tak berujung. */
const MAX_CHUNK_CALLS = FACE_BACKFILL_MAX_TOTAL_PHOTOS;

export function addToReport(
    report: BackfillReport,
    patch: BackfillReport,
): BackfillReport {
    return {
        saved: report.saved + patch.saved,
        alreadySaved: report.alreadySaved + patch.alreadySaved,
        rejectedInconsistent:
            report.rejectedInconsistent + patch.rejectedInconsistent,
        rejectedInvalid: report.rejectedInvalid + patch.rejectedInvalid,
        noFace: report.noFace + patch.noFace,
        failedPhotos: report.failedPhotos + patch.failedPhotos,
    };
}

async function callChunk(
    deps: BackfillDeps,
    cursor: BackfillCursor | null,
): Promise<ActionResult<BackfillChunkResult>> {
    try {
        return await deps.runChunk(cursor);
    } catch {
        return { success: false, error: SERVER_UNREACHABLE_MESSAGE };
    }
}

/**
 * Jalankan bangun referensi: panggil langkah server berulang dengan kursor
 * sampai selesai. Kegagalan pada langkah pertama dilempar sebagai
 * BackfillError; kegagalan di tengah jalan menghentikan proses dan dilaporkan
 * di outcome beserta hasil yang sudah tersimpan.
 */
export async function runFaceBackfill(
    deps: BackfillDeps,
    { onProgress, isCancelled }: BackfillRunOptions,
): Promise<BackfillOutcome> {
    let cursor: BackfillCursor | null = null;
    let state: BackfillOutcome = {
        processed: 0,
        total: 0,
        report: EMPTY_BACKFILL_REPORT,
        isPartial: false,
        error: null,
        isCancelled: false,
    };
    for (let call = 0; call < MAX_CHUNK_CALLS; call += 1) {
        if (isCancelled()) break;
        const response = await callChunk(deps, cursor);
        if (!response.success) {
            if (call === 0) throw new BackfillError(response.error);
            state = { ...state, error: response.error };
            break;
        }
        const chunk = response.data;
        const processed = state.processed + chunk.processedPhotos;
        state = {
            ...state,
            processed,
            total: processed + chunk.remainingPhotos,
            report: addToReport(state.report, chunk.report),
            isPartial: chunk.isPartial,
        };
        onProgress({
            processed: state.processed,
            total: state.total,
            report: state.report,
        });
        if (chunk.isDone || !chunk.nextCursor) break;
        cursor = chunk.nextCursor;
    }
    return { ...state, isCancelled: isCancelled() };
}
