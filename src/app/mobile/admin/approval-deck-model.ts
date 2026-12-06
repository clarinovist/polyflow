import type {
    AdminApprovalDecisionValue,
    AdminApprovalKind,
} from '@/lib/mobile/mobile-admin-approval-model';

/** Jeda undo sebelum keputusan dikirim ke server. */
export const UNDO_WINDOW_MS = 4000;
/** Animasi kartu terbang sebelum keputusan dicatat di antrean lokal. */
export const FLY_OUT_MS = 200;
export const FLY_OUT_DISTANCE_PX = 480;
export const SWIPE_THRESHOLD_PX = 90;
export const SWIPE_ROTATION_DIVISOR = 22;

export const OTHER_REASON_CHOICE = 'Lainnya';
export const REJECT_REASON_PRESETS = [
    'Stok masih cukup',
    'Harga perlu dicek',
    'Ditunda bulan depan',
] as const;
export const REJECT_REASON_CHOICES = [
    ...REJECT_REASON_PRESETS,
    OTHER_REASON_CHOICE,
] as const;
export type RejectReasonChoice = (typeof REJECT_REASON_CHOICES)[number];

export const KIND_LABELS: Record<AdminApprovalKind, string> = {
    PR: 'Permintaan pembelian',
    LEAVE: 'Izin karyawan',
};
export const DECISION_LABELS: Record<AdminApprovalDecisionValue, string> = {
    APPROVE: 'Disetujui',
    REJECT: 'Ditolak',
};
export const DECK_EMPTY_TITLE = 'Tidak ada yang menunggu persetujuan';
export const DECK_EMPTY_HINT =
    'Pengajuan baru dari gudang, PPIC, dan HRD muncul di sini.';
export const STALE_TOAST = 'Sudah diproses di tempat lain';
export const DECISION_ERROR_TOAST = 'Keputusan belum tersimpan. Coba lagi.';

export function resolveRejectReason(
    choice: RejectReasonChoice | null,
    customText: string,
): string | undefined {
    if (choice === null) return undefined;
    const text = choice === OTHER_REASON_CHOICE ? customText.trim() : choice;
    return text.length > 0 ? text : undefined;
}

/** PR wajib alasan penolakan; izin boleh tanpa alasan. */
export function canConfirmReject(
    kind: AdminApprovalKind,
    reason: string | undefined,
): boolean {
    return kind === 'LEAVE' || reason !== undefined;
}

export function resolveSwipeIntent(
    offsetX: number,
): AdminApprovalDecisionValue | null {
    if (offsetX > SWIPE_THRESHOLD_PX) return 'APPROVE';
    if (offsetX < -SWIPE_THRESHOLD_PX) return 'REJECT';
    return null;
}

/** Kekuatan label SETUJUI/TOLAK, 0 sampai 1. */
export function swipeHintStrength(offsetX: number): number {
    return Math.min(Math.abs(offsetX) / SWIPE_THRESHOLD_PX, 1);
}

export function cardTransform(offsetX: number): string {
    return `translateX(${offsetX}px) rotate(${offsetX / SWIPE_ROTATION_DIVISOR}deg)`;
}

export function flyOutOffset(decision: AdminApprovalDecisionValue): number {
    return decision === 'APPROVE' ? FLY_OUT_DISTANCE_PX : -FLY_OUT_DISTANCE_PX;
}

export function prefersReducedMotion(): boolean {
    if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function'
    ) {
        return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
