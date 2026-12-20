import { EMBEDDING_NORM_TOLERANCE, FACE_EMBEDDING_DIM } from './constants';

export type EmbeddingValidation =
    | { ok: true; embedding: number[] }
    | { ok: false; error: string };

function norm(vector: ArrayLike<number>): number {
    let sum = 0;
    for (let i = 0; i < vector.length; i += 1) sum += vector[i] * vector[i];
    return Math.sqrt(sum);
}

/** Salinan vektor berpanjang satu; null bila norma nol atau tak hingga. */
export function l2Normalize(vector: ArrayLike<number>): number[] | null {
    const length = norm(vector);
    if (!Number.isFinite(length) || length === 0) return null;
    return Array.from(vector, (value) => value / length);
}

/** Cosine similarity penuh (tidak mengandalkan masukan sudah dinormalisasi). */
export function cosineSimilarity(
    a: ArrayLike<number>,
    b: ArrayLike<number>,
): number {
    if (a.length !== b.length) return Number.NaN;
    let dot = 0;
    for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
    const denominator = norm(a) * norm(b);
    return denominator === 0 ? Number.NaN : dot / denominator;
}

/**
 * Validasi ketat embedding dari klien (batas sistem): array angka berpanjang
 * tetap, semua berhingga, norma L2 mendekati satu.
 */
export function validateEmbedding(input: unknown): EmbeddingValidation {
    if (!Array.isArray(input) || input.length !== FACE_EMBEDDING_DIM) {
        return { ok: false, error: 'Embedding wajah tidak valid' };
    }
    const values: number[] = [];
    for (const value of input) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            return { ok: false, error: 'Embedding wajah tidak valid' };
        }
        values.push(value);
    }
    if (Math.abs(norm(values) - 1) > EMBEDDING_NORM_TOLERANCE) {
        return { ok: false, error: 'Embedding wajah tidak ternormalisasi' };
    }
    return { ok: true, embedding: values };
}
