/**
 * Bentuk data antrean persetujuan Admin Mobile (PR dan izin karyawan).
 * Berkas ini hanya tipe dan konstanta, dipakai server dan klien.
 */

export type AdminApprovalKind = 'PR' | 'LEAVE';
export type AdminApprovalDecisionValue = 'APPROVE' | 'REJECT';

export interface AdminApprovalItem {
    kind: AdminApprovalKind;
    id: string;
    title: string;
    subtitle: string;
    /** Estimasi nilai dalam Rupiah; null bila harga tidak boleh dilihat atau belum lengkap. */
    amount: number | null;
    /** Mendesak hanya untuk PR berprioritas URGENT. */
    urgent: boolean;
    /** ISO 8601. */
    createdAt: string;
}

export const ADMIN_APPROVAL_QUEUE_LIMIT = 20;
export const ADMIN_APPROVAL_REASON_MAX_LENGTH = 300;
