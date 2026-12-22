/** Tipe pendaftaran foto wajah oleh HRD (aman diimpor klien). */

export type FacePhotoContentType = 'image/jpeg' | 'image/png' | 'image/webp';

export type FaceConfirmationReason =
    /** Kurang dari separuh referensi selfie cocok dengan foto ini. */
    | { code: 'FEW_SELFIE_MATCHES'; matched: number; total: number }
    /** Sudah ada foto HRD dan tidak satu pun cocok. */
    | { code: 'NO_HRD_MATCH' }
    /** Foto lebih mirip karyawan lain. */
    | { code: 'SIMILAR_OTHER_EMPLOYEE'; employeeName: string };

export type FaceEnrollmentResult =
    | { status: 'SAVED'; removedSelfieReferences: number }
    | { status: 'NEEDS_CONFIRMATION'; reasons: FaceConfirmationReason[] }
    | {
          status:
              | 'NO_FACE'
              | 'MULTIPLE_FACES'
              | 'UNREADABLE'
              | 'DUPLICATE'
              | 'LIMIT_REACHED';
      };

export interface HrdFacePhoto {
    id: string;
    url: string;
    createdAt: Date;
}

export interface FaceEnrollmentEmployee {
    id: string;
    name: string;
    code: string;
    selfieReferenceCount: number;
    hrdPhotos: HrdFacePhoto[];
}
