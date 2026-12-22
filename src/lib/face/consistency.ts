import {
    FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY,
    FACE_MATCH_THRESHOLD,
} from './constants';
import { cosineSimilarity } from './embedding';

/**
 * Foto HRD adalah acuan utama (murni, tanpa DB). Tanpa foto HRD hasilnya selalu
 * true, sehingga aturan lama pemanggil berlaku apa adanya; bila ada, selfie
 * hanya diterima jika cosine >= ambang dengan minimal satu foto HRD.
 */
export function isAcceptedByHrdReferences(
    candidate: readonly number[],
    hrdReferences: readonly (readonly number[])[],
    threshold: number = FACE_MATCH_THRESHOLD,
): boolean {
    if (hrdReferences.length === 0) return true;
    return hrdReferences.some(
        (reference) => cosineSimilarity(candidate, reference) >= threshold,
    );
}

/**
 * Saringan konsistensi referensi satu karyawan (murni, tanpa DB).
 *
 * Himpunan = referensi lama + embedding baru. Bila jumlahnya kurang dari
 * FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY, semua embedding baru lolos (data
 * terlalu sedikit untuk menilai). Selain itu embedding baru lolos hanya bila
 * cosine-nya >= ambang dengan setidaknya separuh (dibulatkan ke atas) dari
 * embedding LAIN dalam himpunan, supaya selfie titipan (orang lain) tidak
 * menjadi referensi. Mengembalikan satu boolean per embedding baru.
 */
export function selectConsistentEmbeddings(
    existing: readonly (readonly number[])[],
    incoming: readonly (readonly number[])[],
    threshold: number = FACE_MATCH_THRESHOLD,
): boolean[] {
    const all = [...existing, ...incoming];
    if (all.length < FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY) {
        return incoming.map(() => true);
    }
    const required = Math.ceil((all.length - 1) / 2);
    return incoming.map((candidate, index) => {
        const selfIndex = existing.length + index;
        let agreeing = 0;
        for (let i = 0; i < all.length; i += 1) {
            if (i === selfIndex) continue;
            if (cosineSimilarity(candidate, all[i]) >= threshold) agreeing += 1;
        }
        return agreeing >= required;
    });
}
