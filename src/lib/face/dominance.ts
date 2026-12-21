import { FACE_DOMINANT_MAX_SECOND_AREA_RATIO } from './constants';

/** Bagian hasil baca wajah yang dibutuhkan aturan wajah dominan. */
export interface FaceCountReading {
    faceCount: number;
    /** Luas wajah terbesar kedua / luas wajah terbesar (0 bila hanya satu wajah). */
    secondFaceAreaRatio: number;
}

/**
 * Wajah terbesar yang jauh lebih besar dari wajah lain dianggap orang di depan
 * kiosk: orang yang antre di belakang tampak jauh lebih kecil, sedangkan dua
 * wajah yang sama-sama dekat tetap ditolak.
 */
export function isDominantFace(reading: FaceCountReading): boolean {
    return (
        reading.faceCount === 1 ||
        reading.secondFaceAreaRatio <= FACE_DOMINANT_MAX_SECOND_AREA_RATIO
    );
}
