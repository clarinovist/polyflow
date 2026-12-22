import { FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE } from '@/lib/face/constants';
import type {
    FaceConfirmationReason,
    FaceEnrollmentResult,
} from '@/lib/face/enrollment-types';

export type OutcomeTone = 'success' | 'warning' | 'error';

export interface UploadOutcome {
    tone: OutcomeTone;
    message: string;
}

type RejectedStatus = Exclude<
    FaceEnrollmentResult['status'],
    'SAVED' | 'NEEDS_CONFIRMATION'
>;

export const UNREADABLE_MESSAGE = 'Foto tidak dapat dibaca, pakai JPG/PNG.';

const REJECTED_MESSAGES: Record<RejectedStatus, string> = {
    NO_FACE:
        'Wajah tidak ditemukan. Pakai foto dekat, menghadap depan, dan terang.',
    MULTIPLE_FACES:
        'Ada lebih dari satu wajah. Pakai foto karyawan itu sendirian.',
    UNREADABLE: UNREADABLE_MESSAGE,
    DUPLICATE: 'Foto ini sudah pernah diunggah.',
    LIMIT_REACHED: `Sudah ada ${FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE} foto HRD. Hapus salah satu dulu.`,
};

export const CANCELLED_OUTCOME: UploadOutcome = {
    tone: 'warning',
    message: 'Tidak disimpan (dibatalkan).',
};

const STILL_UNCONFIRMED_OUTCOME: UploadOutcome = {
    tone: 'error',
    message: 'Data wajah baru saja berubah. Unggah lagi foto ini.',
};

export function describeResult(result: FaceEnrollmentResult): UploadOutcome {
    if (result.status === 'NEEDS_CONFIRMATION') {
        return STILL_UNCONFIRMED_OUTCOME;
    }
    if (result.status !== 'SAVED') {
        return { tone: 'error', message: REJECTED_MESSAGES[result.status] };
    }
    const removed = result.removedSelfieReferences;
    return {
        tone: 'success',
        message:
            removed > 0
                ? `Tersimpan. ${removed} referensi selfie yang tidak cocok dibuang.`
                : 'Tersimpan.',
    };
}

export function describeReason(reason: FaceConfirmationReason): string {
    switch (reason.code) {
        case 'FEW_SELFIE_MATCHES':
            return `Hanya ${reason.matched} dari ${reason.total} selfie absen lama yang cocok dengan foto ini.`;
        case 'NO_HRD_MATCH':
            return 'Foto ini berbeda dari foto HRD yang sudah ada.';
        case 'SIMILAR_OTHER_EMPLOYEE':
            return `Wajah di foto ini lebih mirip ${reason.employeeName}.`;
    }
}
