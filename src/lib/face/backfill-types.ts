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

/** Posisi terakhir yang sudah diproses di daftar kandidat (urut nama, lalu ID). */
export interface BackfillCursor {
    employeeName: string;
    employeeId: string;
}

export interface ServerBackfillReport extends FaceBackfillSummary {
    /** Bukan tepat satu wajah di foto. */
    noFace: number;
    /** Foto gagal dimuat atau dianalisis. */
    failedPhotos: number;
}

/** Hasil satu langkah proses server (halaman HRD memanggil berulang sampai selesai). */
export interface BackfillChunkResult {
    report: ServerBackfillReport;
    /** Foto yang diproses pada panggilan ini. */
    processedPhotos: number;
    /** Foto yang masih menunggu setelah panggilan ini. */
    remainingPhotos: number;
    /** Kirim balik pada panggilan berikutnya; null bila selesai. */
    nextCursor: BackfillCursor | null;
    isDone: boolean;
    /** Daftar kandidat terpotong batas total/pindai: jalankan lagi setelah selesai. */
    isPartial: boolean;
}
