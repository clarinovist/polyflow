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
    SundayWorkMode,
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
            label: 'Dibayar sebatas jam lembur di absensi',
            description:
                'Jam disetujui dibayar hanya sampai jam kerja yang melebihi jam shift di absensi tanggal itu. Contoh: disetujui 3 jam, absensi mencatat 1 jam lebih → dibayar 1 jam. Pilihan bawaan.',
        },
        {
            value: 'APPROVED_HOURS',
            label: 'Sesuai jam yang disetujui',
            description:
                'Jam yang disetujui dibayar penuh dengan tarif lembur karyawan, selama karyawan hadir di tanggal itu. Contoh: disetujui 3 jam, absensi mencatat 1 jam lebih → dibayar 3 jam (asal hadir hari itu).',
        },
    ];

export const SUNDAY_WORK_OPTIONS: readonly RuleOption<SundayWorkMode>[] = [
    {
        value: 'NORMAL',
        label: 'Sama seperti hari lain',
        description: 'Upah hari Minggu tidak ditambah. Pilihan bawaan.',
    },
    {
        value: 'DOUBLE',
        label: 'Dibayar 2x upah harian',
        description:
            'Karyawan harian yang masuk di hari Minggu mendapat dua kali upah harian. Lembur tidak dikali dua.',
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
        value: 'SECOND_WEEK',
        label: 'Sebulan sekali di minggu kedua',
        description:
            'Iuran sebulan dipotong sekaligus di minggu gajian kedua, yaitu yang berakhir tanggal 8–14.',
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

export type RoundingStep = Exclude<RoundingUnit, 0>;

/** Dasar contoh pembulatan: kelipatan semua pilihan, jadi hasilnya mudah dibandingkan. */
const ROUNDING_EXAMPLE_BASE = 314_000;
const PERCENT_DENOMINATOR = 10;
const NEAREST_DOWN_TENTHS = 4;
const NEAREST_UP_TENTHS = 5;
const UP_TENTHS = 1;
const DOWN_TENTHS = 9;

function formatRupiah(amount: number): string {
    return 'Rp ' + String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function exampleAmount(step: RoundingStep, tenths: number): number {
    return ROUNDING_EXAMPLE_BASE + (step / PERCENT_DENOMINATOR) * tenths;
}

function roundingExample(
    step: RoundingStep,
    tenths: number,
    result: number,
): string {
    return `${formatRupiah(exampleAmount(step, tenths))} menjadi ${formatRupiah(result)}`;
}

/** Contoh pembulatan mengikuti kelipatan yang dipilih. */
export function roundingDirectionOptions(
    step: RoundingStep,
): readonly RuleOption<RoundingDirection>[] {
    const base = ROUNDING_EXAMPLE_BASE;
    const prefix = `Contoh kelipatan ${formatRupiah(step)}: `;
    return [
        {
            value: 'NEAREST',
            label: 'Ke kelipatan terdekat',
            description:
                prefix +
                roundingExample(step, NEAREST_DOWN_TENTHS, base) +
                ', ' +
                roundingExample(step, NEAREST_UP_TENTHS, base + step) +
                '.',
        },
        {
            value: 'UP',
            label: 'Selalu ke atas',
            description:
                prefix + roundingExample(step, UP_TENTHS, base + step) + '.',
        },
        {
            value: 'DOWN',
            label: 'Selalu ke bawah',
            description:
                prefix + roundingExample(step, DOWN_TENTHS, base) + '.',
        },
    ];
}
