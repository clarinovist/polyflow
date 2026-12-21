import {
    FACE_CAPTURE_OUTCOMES,
    FACE_DIAGNOSTIC_MAX_DURATION_MS,
} from './constants';
import { validateEmbedding } from './embedding';

export type FaceCaptureOutcome = (typeof FACE_CAPTURE_OUTCOMES)[number];

/** Telemetri pengambilan wajah dari kiosk (tidak dipercaya; divalidasi ketat). */
export interface KioskFaceDiagnostics {
    outcome: FaceCaptureOutcome;
    /** Milidetik dari selfie diambil sampai hasil wajah siap, bila diketahui. */
    durationMs?: number;
}

/** Bukti wajah dari kiosk yang menyertai clock-in (tidak dipercaya; divalidasi ketat). */
export interface KioskFaceInput {
    embedding: number[];
    /** Skor deteksi wajah 0..1. */
    quality: number;
    /** Kandidat teratas yang sempat ditampilkan; hanya untuk log akurasi. */
    suggestedEmployeeId?: string | null;
    suggestedScore?: number | null;
}

export type ParsedKioskFaceInput =
    | { ok: true; value: Required<KioskFaceInput> }
    | { ok: false; error: string };

const MAX_ID_LENGTH = 100;
const INVALID_FACE_INPUT = 'Data wajah tidak valid';

const isFiniteInRange = (value: unknown, min: number, max: number) =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max;

function parseSuggestedId(value: unknown): string | null | undefined {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_ID_LENGTH) {
        return undefined;
    }
    return trimmed;
}

function parseSuggestedScore(value: unknown): number | null | undefined {
    if (value === undefined || value === null) return null;
    return isFiniteInRange(value, -1, 1) ? (value as number) : undefined;
}

export function parseKioskFaceInput(input: unknown): ParsedKioskFaceInput {
    if (typeof input !== 'object' || input === null) {
        return { ok: false, error: INVALID_FACE_INPUT };
    }
    const raw = input as Record<string, unknown>;
    const embedding = validateEmbedding(raw.embedding);
    if (!embedding.ok) return { ok: false, error: embedding.error };
    if (!isFiniteInRange(raw.quality, 0, 1)) {
        return { ok: false, error: INVALID_FACE_INPUT };
    }
    const suggestedEmployeeId = parseSuggestedId(raw.suggestedEmployeeId);
    const suggestedScore = parseSuggestedScore(raw.suggestedScore);
    if (suggestedEmployeeId === undefined || suggestedScore === undefined) {
        return { ok: false, error: INVALID_FACE_INPUT };
    }
    return {
        ok: true,
        value: {
            embedding: embedding.embedding,
            quality: raw.quality as number,
            suggestedEmployeeId,
            suggestedScore,
        },
    };
}

const isCaptureOutcome = (value: unknown): value is FaceCaptureOutcome =>
    FACE_CAPTURE_OUTCOMES.some((outcome) => outcome === value);

/**
 * Telemetri hanya untuk log: yang tidak valid dibuang diam-diam (null), tidak
 * pernah menggagalkan absen. Hasil tidak dikenal -> semuanya dibuang; durasi
 * di luar 0..batas atau bukan bilangan bulat -> hanya durasi yang dibuang.
 */
export function parseKioskFaceDiagnostics(
    input: unknown,
): KioskFaceDiagnostics | null {
    if (typeof input !== 'object' || input === null) return null;
    const raw = input as Record<string, unknown>;
    if (!isCaptureOutcome(raw.outcome)) return null;
    const { durationMs } = raw;
    const isDurationValid =
        typeof durationMs === 'number' &&
        Number.isInteger(durationMs) &&
        durationMs >= 0 &&
        durationMs <= FACE_DIAGNOSTIC_MAX_DURATION_MS;
    return isDurationValid
        ? { outcome: raw.outcome, durationMs }
        : { outcome: raw.outcome };
}
