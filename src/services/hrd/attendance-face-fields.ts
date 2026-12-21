/**
 * Kolom hasil cocok-wajah absen /my adalah penanda untuk HRD. Karyawan tidak
 * boleh tahu hasilnya, jadi respons ke karyawan/kiosk membuangnya.
 */
const FACE_FIELD_KEYS = ['clockInFaceStatus', 'clockOutFaceStatus'] as const;

export type FaceFieldKey = (typeof FACE_FIELD_KEYS)[number];

/** Salinan record tanpa kolom wajah; input tidak diubah. */
export function omitFaceFields<T extends object>(
    record: T,
): Omit<T, FaceFieldKey> {
    const copy = { ...record } as Record<string, unknown>;
    for (const key of FACE_FIELD_KEYS) delete copy[key];
    return copy as Omit<T, FaceFieldKey>;
}
