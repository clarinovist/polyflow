/**
 * Teks pilihan aturan gaji mingguan untuk HRD. Bahasa sehari-hari, tanpa istilah teknis.
 */

import type {
    BonusLeaveRule,
    BpjsTiming,
    DailyWageMode,
    ManualOvertimeBasis,
    OvertimeSource,
    RoundingDirection,
    WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';

export interface RuleOption<T extends string> {
    value: T;
    label: string;
    /** Penjelasan di bawah label; dikosongkan bila labelnya sudah jelas. */
    description?: string;
}

/** Senin dulu, sesuai kebiasaan kalender kerja; nilainya mengikuti Date#getUTCDay. */
export const WEEK_START_OPTIONS: readonly { value: number; label: string }[] = [
    { value: 1, label: 'Senin' },
    { value: 2, label: 'Selasa' },
    { value: 3, label: 'Rabu' },
    { value: 4, label: 'Kamis' },
    { value: 5, label: 'Jumat' },
    { value: 6, label: 'Sabtu' },
    { value: 0, label: 'Minggu' },
];

export const DAILY_WAGE_OPTIONS: readonly RuleOption<DailyWageMode>[] = [
    {
        value: 'PRORATA',
        label: 'Sesuai jam kerja',
        description: 'Kurang jam, upah berkurang sebanding. Pilihan bawaan.',
    },
    {
        value: 'TOLERANCE',
        label: 'Penuh bila kekurangan jam masih dalam toleransi',
        description:
            'Contoh toleransi 15 menit: pulang 10 menit lebih awal tetap dibayar penuh, lebih dari itu dihitung sesuai jam kerja.',
    },
    {
        value: 'FULL_DAY',
        label: 'Selalu penuh selama hadir',
        description:
            'Upah satu shift penuh selama absen masuk dan pulang tercatat, berapa pun jam kerjanya.',
    },
];

export const OVERTIME_OPTIONS: readonly RuleOption<OvertimeSource>[] = [
    {
        value: 'AUTO',
        label: 'Otomatis dari jam absensi',
        description:
            'Jam kerja yang melebihi jam shift dibayar sebagai lembur. Pilihan bawaan.',
    },
    {
        value: 'MANUAL',
        label: 'Hanya lembur yang disetujui',
        description:
            'Lembur dibayar bila sudah disetujui atau dicatat HRD di halaman Lembur.',
    },
    {
        value: 'NONE',
        label: 'Tidak dihitung',
        description:
            'Lembur tidak dibayar di rekap ini (misalnya dibayar terpisah di luar sistem).',
    },
];

export const MANUAL_OVERTIME_BASIS_OPTIONS: readonly RuleOption<ManualOvertimeBasis>[] =
    [
        {
            value: 'ATTENDANCE_CAPPED',
            label: 'Paling banyak sebesar jam lebih di absensi',
            description:
                'Jam disetujui dibayar hanya sampai jam kerja yang melebihi jam shift di absensi tanggal itu. Pilihan bawaan.',
        },
        {
            value: 'APPROVED_HOURS',
            label: 'Sesuai jam yang disetujui',
            description:
                'Jam yang disetujui dibayar penuh dengan tarif lembur karyawan, selama karyawan hadir di tanggal itu, walau absensi tidak mencatat jam lebih.',
        },
    ];

export const BONUS_LEAVE_OPTIONS: readonly RuleOption<BonusLeaveRule>[] = [
    {
        value: 'STRICT',
        label: 'Tidak dihitung hadir',
        description:
            'Hanya hari masuk kerja yang dihitung. Hari izin, sakit, atau cuti tidak menambah jumlah hari hadir.',
    },
    {
        value: 'PAID_LEAVE_COUNTS',
        label: 'Sakit dan cuti dihitung hadir',
        description:
            'Sakit, cuti tahunan, dan cuti melahirkan yang disetujui dihitung hadir. Izin biasa tidak.',
    },
    {
        value: 'APPROVED_LEAVE_COUNTS',
        label: 'Semua izin yang disetujui dihitung hadir',
        description:
            'Sakit, cuti, dan izin yang sudah disetujui dihitung hadir. Alpa tetap tidak.',
    },
];

export const BPJS_TIMING_OPTIONS: readonly RuleOption<BpjsTiming>[] = [
    {
        value: 'MONTH_END_WEEK',
        label: 'Sebulan sekali',
        description:
            'Iuran sebulan dipotong sekaligus di minggu gajian yang memuat hari terakhir bulan. Pilihan bawaan.',
    },
    {
        value: 'EVERY_WEEK',
        label: 'Dicicil empat kali',
        description:
            'Seperempat iuran dipotong tiap minggu gajian, empat kali sebulan. Bila sebulan ada lima minggu gajian, minggu kelima tidak dipotong.',
    },
];

/** Nilai pilihan di layar; disimpan sebagai boolean requireAttendance. */
export type PieceWorkChoice = 'REQUIRED' | 'NOT_REQUIRED';

export function pieceWorkChoiceOf(
    rule: WeeklyPayrollPolicy['pieceWork'],
): PieceWorkChoice {
    return rule.requireAttendance ? 'REQUIRED' : 'NOT_REQUIRED';
}

export function pieceWorkRuleOf(
    choice: PieceWorkChoice,
): WeeklyPayrollPolicy['pieceWork'] {
    return { requireAttendance: choice === 'REQUIRED' };
}

export const PIECE_WORK_OPTIONS: readonly RuleOption<PieceWorkChoice>[] = [
    {
        value: 'REQUIRED',
        label: 'Hanya bila ada absensi hadir',
        description:
            'Hasil produksi di tanggal tanpa absen masuk tidak dibayar. Pilihan bawaan.',
    },
    {
        value: 'NOT_REQUIRED',
        label: 'Sesuai hasil produksi, tanpa melihat absensi',
        description:
            'Semua hasil produksi yang sudah bertarif dibayar, walau karyawan tidak absen di tanggal itu.',
    },
];

export type RoundingUnit = WeeklyPayrollPolicy['rounding']['unit'];
export type RoundingUnitKey = '0' | '100' | '500' | '1000';

export const ROUNDING_UNIT_BY_KEY: Record<RoundingUnitKey, RoundingUnit> = {
    '0': 0,
    '100': 100,
    '500': 500,
    '1000': 1000,
};

export const ROUNDING_KEY_BY_UNIT: Record<RoundingUnit, RoundingUnitKey> = {
    0: '0',
    100: '100',
    500: '500',
    1000: '1000',
};

export const ROUNDING_UNIT_OPTIONS: readonly RuleOption<RoundingUnitKey>[] = [
    {
        value: '0',
        label: 'Tidak dibulatkan',
        description: 'Total dibayar apa adanya. Pilihan bawaan.',
    },
    { value: '100', label: 'Kelipatan Rp 100' },
    { value: '500', label: 'Kelipatan Rp 500' },
    { value: '1000', label: 'Kelipatan Rp 1.000' },
];

export const ROUNDING_DIRECTION_OPTIONS: readonly RuleOption<RoundingDirection>[] =
    [
        {
            value: 'NEAREST',
            label: 'Ke kelipatan terdekat',
            description:
                'Contoh kelipatan Rp 1.000: Rp 314.400 menjadi Rp 314.000, Rp 314.500 menjadi Rp 315.000.',
        },
        {
            value: 'UP',
            label: 'Selalu ke atas',
            description:
                'Contoh kelipatan Rp 1.000: Rp 314.100 menjadi Rp 315.000.',
        },
        {
            value: 'DOWN',
            label: 'Selalu ke bawah',
            description:
                'Contoh kelipatan Rp 1.000: Rp 314.900 menjadi Rp 314.000.',
        },
    ];
