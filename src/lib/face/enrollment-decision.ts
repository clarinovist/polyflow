/** Keputusan pendaftaran foto wajah HRD (murni, tanpa DB). */
import { isAcceptedByHrdReferences } from './consistency';
import {
    FACE_MATCH_THRESHOLD,
    FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE,
} from './constants';
import { cosineSimilarity } from './embedding';
import type { FaceConfirmationReason } from './enrollment-types';
import { rankFaceSuggestions, type FaceGalleryEntry } from './matcher';

export interface EmployeeReferenceRow {
    source: 'ATTENDANCE' | 'HRD_UPLOAD';
    sourcePhotoUrl: string;
    embedding: number[];
}

export function splitBySource(rows: readonly EmployeeReferenceRow[]) {
    const pick = (isHrd: boolean) =>
        rows
            .filter((row) => (row.source === 'HRD_UPLOAD') === isHrd)
            .map((row) => row.embedding);
    return { hrd: pick(true), selfie: pick(false) };
}

/** Duplikat (isi berkas sama) diperiksa sebelum batas jumlah foto HRD. */
export function findBlockReason(
    rows: readonly EmployeeReferenceRow[],
    fingerprint: string,
): 'DUPLICATE' | 'LIMIT_REACHED' | null {
    const hrdRows = rows.filter((row) => row.source === 'HRD_UPLOAD');
    const isDuplicate = hrdRows.some((row) =>
        row.sourcePhotoUrl.split('/').pop()?.startsWith(`${fingerprint}-`),
    );
    if (isDuplicate) return 'DUPLICATE';
    return hrdRows.length >= FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE
        ? 'LIMIT_REACHED'
        : null;
}

/** Ketidakcocokan dengan referensi karyawan itu sendiri (kemungkinan salah pilih). */
export function findOwnMismatchReasons(
    embedding: readonly number[],
    rows: readonly EmployeeReferenceRow[],
): FaceConfirmationReason[] {
    const { hrd, selfie } = splitBySource(rows);
    const matched = selfie.filter(
        (reference) =>
            cosineSimilarity(embedding, reference) >= FACE_MATCH_THRESHOLD,
    ).length;
    const reasons: FaceConfirmationReason[] = [];
    if (matched * 2 < selfie.length) {
        reasons.push({
            code: 'FEW_SELFIE_MATCHES',
            matched,
            total: selfie.length,
        });
    }
    if (!isAcceptedByHrdReferences(embedding, hrd)) {
        reasons.push({ code: 'NO_HRD_MATCH' });
    }
    return reasons;
}

/** Karyawan lain yang skornya di atas ambang DAN lebih tinggi dari karyawan ini. */
export function findSimilarOtherReason(
    embedding: readonly number[],
    employeeId: string,
    gallery: readonly FaceGalleryEntry[],
): FaceConfirmationReason | null {
    const [closest] = rankFaceSuggestions(
        embedding,
        gallery.filter((entry) => entry.employeeId !== employeeId),
        { limit: 1 },
    );
    if (!closest) return null;
    const ownScores = gallery
        .filter((entry) => entry.employeeId === employeeId)
        .map((entry) => cosineSimilarity(embedding, entry.embedding))
        .filter(Number.isFinite);
    if (closest.score <= Math.max(-1, ...ownScores)) return null;
    return { code: 'SIMILAR_OTHER_EMPLOYEE', employeeName: closest.name };
}
