import type {
    ManualOvertimeBasis,
    OvertimeSource,
} from '@/services/hrd/weekly-payroll-policy';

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
    value: OvertimeStatus | 'ALL';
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
