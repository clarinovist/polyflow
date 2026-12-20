import { FACE_MATCH_THRESHOLD, FACE_MAX_SUGGESTIONS } from './constants';
import { cosineSimilarity } from './embedding';

export interface FaceGalleryEntry {
    employeeId: string;
    name: string;
    code: string;
    embedding: readonly number[];
}

export interface FaceSuggestion {
    employeeId: string;
    name: string;
    code: string;
    score: number;
}

interface RankOptions {
    threshold?: number;
    limit?: number;
}

/**
 * Cosine query vs galeri; skor per karyawan = skor maksimum dari semua
 * embedding-nya. Hanya karyawan di atas ambang yang dikembalikan, urut turun.
 */
export function rankFaceSuggestions(
    query: readonly number[],
    gallery: readonly FaceGalleryEntry[],
    {
        threshold = FACE_MATCH_THRESHOLD,
        limit = FACE_MAX_SUGGESTIONS,
    }: RankOptions = {},
): FaceSuggestion[] {
    const best = new Map<string, FaceSuggestion>();
    for (const entry of gallery) {
        const score = cosineSimilarity(query, entry.embedding);
        if (!Number.isFinite(score) || score < threshold) continue;
        const current = best.get(entry.employeeId);
        if (current && current.score >= score) continue;
        best.set(entry.employeeId, {
            employeeId: entry.employeeId,
            name: entry.name,
            code: entry.code,
            score,
        });
    }
    return [...best.values()]
        .sort(
            (a, b) =>
                b.score - a.score || a.employeeId.localeCompare(b.employeeId),
        )
        .slice(0, limit);
}
