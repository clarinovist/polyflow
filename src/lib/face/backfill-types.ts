/** Tipe bersama (klien + server) untuk bangun referensi wajah dari selfie lama. */

export interface FaceBackfillCandidate {
    employeeId: string;
    employeeName: string;
    /** Selfie terbaru dulu, belum punya embedding versi model sekarang. */
    photoUrls: string[];
}

export interface FaceBackfillListing {
    candidates: FaceBackfillCandidate[];
    employeeCount: number;
    photoCount: number;
    /** true bila masih ada kandidat lain (batas total / pindai tercapai): jalankan lagi. */
    isPartial: boolean;
}

export interface FaceBackfillItem {
    employeeId: string;
    photoUrl: string;
    embedding: number[];
    quality: number;
}

export interface FaceBackfillSummary {
    saved: number;
    /** URL sudah punya embedding (dilewati, bukan kesalahan). */
    alreadySaved: number;
    /** Wajah tidak cocok dengan mayoritas wajah lain karyawan itu. */
    rejectedInconsistent: number;
    /** Pasangan foto-karyawan palsu, embedding/kualitas rusak, atau duplikat. */
    rejectedInvalid: number;
}
