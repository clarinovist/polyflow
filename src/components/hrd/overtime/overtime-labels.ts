import { formatOvertimeDate } from '@/lib/hrd/overtime-presets';
import type {
    ManualOvertimeBasis,
    OvertimeSource,
} from '@/services/hrd/weekly-payroll-policy';

export type OvertimeAction = 'APPROVE' | 'REJECT' | 'CANCEL';
export type OvertimeFilter = OvertimeStatus | 'ALL';
export type OvertimeStatusCounts = Record<OvertimeStatus, number>;
export type OvertimeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type OvertimeRequestSourceLabel = 'KIOSK' | 'SELF_SERVICE' | 'HRD';

export const OVERTIME_STATUS_LABEL: Record<OvertimeStatus, string> = {
    PENDING: 'Menunggu',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
    CANCELLED: 'Dibatalkan',
};

export const OVERTIME_STATUS_BADGE: Record<OvertimeStatus, string> = {
    PENDING: 'bg-amber-500/10 text-amber-700',
    APPROVED: 'bg-green-500/10 text-green-700',
    REJECTED: 'bg-red-500/10 text-red-700',
    CANCELLED: 'bg-muted text-muted-foreground',
};

export const OVERTIME_SOURCE_LABEL: Record<OvertimeRequestSourceLabel, string> =
    {
        KIOSK: 'Kiosk',
        SELF_SERVICE: 'HP karyawan',
        HRD: 'Dicatat HRD',
    };

export const OVERTIME_FILTERS: ReadonlyArray<{
    value: OvertimeFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'Semua' },
    { value: 'PENDING', label: 'Menunggu' },
    { value: 'APPROVED', label: 'Disetujui' },
    { value: 'REJECTED', label: 'Ditolak' },
    { value: 'CANCELLED', label: 'Dibatalkan' },
];

/** Penjelasan pengaruh daftar ini ke gaji, menurut aturan lembur tenant. */
export const OVERTIME_POLICY_NOTE: Record<
    OvertimeSource,
    { tone: 'info' | 'warning'; text: string }
> = {
    MANUAL: {
        tone: 'info',
        text: 'Aturan lembur: Manual. Gaji mingguan karyawan harian hanya membayar lembur yang disetujui di sini, paling banyak sebesar jam lembur di absensi tanggal itu.',
    },
    AUTO: {
        tone: 'warning',
        text: 'Aturan lembur saat ini: Otomatis dari jam absensi. Persetujuan di sini belum memengaruhi gaji. Ubah ke "Manual" di Aturan Gaji Mingguan bila lembur harus disetujui dulu.',
    },
    NONE: {
        tone: 'warning',
        text: 'Aturan lembur saat ini: Tidak dihitung. Persetujuan di sini belum memengaruhi gaji. Ubah ke "Manual" di Aturan Gaji Mingguan agar lembur yang disetujui ikut dibayar.',
    },
};

const APPROVED_HOURS_NOTE = {
    tone: 'info',
    text: 'Aturan lembur: Manual. Gaji mingguan karyawan harian membayar lembur yang disetujui di sini sesuai jam yang disetujui, selama karyawan hadir di tanggal itu.',
} as const;

/** True bila jam disetujui dibayar penuh tanpa batas jam lembur absensi. */
export function paysApprovedHoursInFull(
    source: OvertimeSource,
    basis: ManualOvertimeBasis,
): boolean {
    return source === 'MANUAL' && basis === 'APPROVED_HOURS';
}

/** Keterangan aturan lembur untuk halaman Lembur, mengikuti sumber dan dasar jam. */
export function overtimePolicyNote(
    source: OvertimeSource,
    basis: ManualOvertimeBasis,
): { tone: 'info' | 'warning'; text: string } {
    return paysApprovedHoursInFull(source, basis)
        ? APPROVED_HOURS_NOTE
        : OVERTIME_POLICY_NOTE[source];
}

/** Kalimat saat daftar kosong, per filter. */
export const OVERTIME_EMPTY_MESSAGE: Record<OvertimeFilter, string> = {
    ALL: 'Belum ada pengajuan lembur.',
    PENDING: 'Tidak ada pengajuan yang menunggu.',
    APPROVED: 'Belum ada lembur yang disetujui.',
    REJECTED: 'Belum ada pengajuan yang ditolak.',
    CANCELLED: 'Belum ada lembur yang dibatalkan.',
};

/** Tautan chip filter. "Semua" ditulis eksplisit supaya tidak tertimpa bawaan "Menunggu". */
export function overtimeFilterHref(value: OvertimeFilter): string {
    return `/hrd/overtime?status=${value}`;
}

/** Teks chip filter beserta jumlah pengajuannya, mis. "Menunggu (3)". */
export function overtimeFilterLabel(
    filter: { value: OvertimeFilter; label: string },
    counts: OvertimeStatusCounts,
): string {
    const total =
        filter.value === 'ALL'
            ? Object.values(counts).reduce((sum, n) => sum + n, 0)
            : counts[filter.value];
    return `${filter.label} (${total})`;
}

/** Keterangan di kolom "Perkiraan dibayar" bila angkanya kosong (—). */
export function unpaidEstimateNote(status: OvertimeStatus): string {
    return status === 'PENDING' ? 'belum disetujui' : 'tidak dibayar';
}

export interface OvertimeImpact {
    tone: 'info' | 'warning';
    text: string;
}

const ACTION_NOUN: Record<OvertimeAction, string> = {
    APPROVE: 'persetujuan ini',
    REJECT: 'penolakan ini',
    CANCEL: 'pembatalan ini',
};

/** Dampak satu tindakan ke gaji, menurut aturan lembur tenant. */
export function overtimeActionImpact(
    action: OvertimeAction,
    source: OvertimeSource,
    target: { status: OvertimeStatus; workDate: string },
): OvertimeImpact {
    const noun = ACTION_NOUN[action];
    if (source === 'AUTO') {
        return {
            tone: 'info',
            text: `Aturan lembur saat ini Otomatis: ${noun} tidak mengubah gaji; lembur dibayar dari absensi.`,
        };
    }
    if (source === 'NONE') {
        return {
            tone: 'info',
            text: `Aturan lembur saat ini Tidak dihitung: ${noun} tidak mengubah gaji; lembur tidak dibayar lewat gaji.`,
        };
    }
    if (action === 'APPROVE') {
        return {
            tone: 'info',
            text: 'Jam yang disetujui masuk upah lembur minggu gajian tanggal itu.',
        };
    }
    if (action === 'CANCEL' && target.status === 'APPROVED') {
        return {
            tone: 'warning',
            text: `Lembur ini tidak dibayar lagi. Gaji minggu yang memuat tanggal ${formatOvertimeDate(target.workDate)} ikut berubah.`,
        };
    }
    return { tone: 'info', text: 'Lembur ini tidak dibayar.' };
}

/** Tombol Setujui hanya jadi tombol utama bila persetujuan memang memengaruhi gaji. */
export function isApprovalPrimary(source: OvertimeSource): boolean {
    return source === 'MANUAL';
}
