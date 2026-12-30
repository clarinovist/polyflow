/**
 * Aturan gaji mingguan yang dipilih HRD per tenant (AppSetting `payroll.weeklyRules`).
 *
 * Modul murni tanpa akses DB. Nilai bawaan sama persis dengan perilaku sebelum
 * aturan bisa dipilih, jadi tenant yang belum pernah menyimpan aturan tidak
 * berubah hitungannya. Aturan hanya berlaku untuk karyawan harian/borongan;
 * karyawan bulanan tetap lewat slip bulanan.
 *
 * Plan: docs/plan/2026-12-15-aturan-gaji-mingguan.md (lokal).
 */

import { z } from 'zod';
import { round2 } from './payroll-monthly-math';
import {
    cutoffsOfPeriod,
    payCutoffsSchema,
    type PayCutoff,
} from './pay-period';
import { isSundayDateKey } from './weekly-sunday-work';
import { isLastWeekOfMonth } from './week-range';

export const WEEKLY_PAYROLL_POLICY_KEY = 'payroll.weeklyRules';

export const DAILY_WAGE_MODES = ['PRORATA', 'TOLERANCE', 'FULL_DAY'] as const;
/** MANUAL: hanya jam lembur yang disetujui HRD (OvertimeRequest), lihat manual-overtime.ts. */
export const OVERTIME_SOURCES = ['AUTO', 'NONE', 'MANUAL'] as const;
/**
 * Dasar jam yang dibayar pada sumber MANUAL. ATTENDANCE_CAPPED: paling banyak
 * sebesar jam lembur di absensi. APPROVED_HOURS: sesuai jam yang disetujui.
 */
export const MANUAL_OVERTIME_BASES = [
    'ATTENDANCE_CAPPED',
    'APPROVED_HOURS',
] as const;
export const BONUS_LEAVE_RULES = [
    'STRICT',
    'PAID_LEAVE_COUNTS',
    'APPROVED_LEAVE_COUNTS',
] as const;
export const BPJS_TIMINGS = [
    'MONTH_END_WEEK',
    'SECOND_WEEK',
    'EVERY_WEEK',
] as const;
export const ROUNDING_DIRECTIONS = ['NEAREST', 'UP', 'DOWN'] as const;
export const SUNDAY_WORK_MODES = ['NORMAL', 'DOUBLE'] as const;

export const MAX_TOLERANCE_MINUTES = 240;
/** Batas toleransi lembur (menit); lembur sekecil ini tidak dihitung. */
export const MAX_OVERTIME_TOLERANCE_MINUTES = 120;
export const MAX_ATTENDANCE_BONUS_AMOUNT = 10_000_000;

const DAYS_PER_WEEK = 7;
const MINUTES_PER_HOUR = 60;
/** Sama dengan batas jam wajar di attendance-service (MAX_ATTENDANCE_SHIFT_HOURS). */
const MAX_PAID_SHIFT_HOURS = 24;
const BPJS_WEEKLY_PARTS = 4;
const BPJS_SECOND_WEEK = 2;
const CENTS = 100;

const DAY_NAMES = [
    'Minggu',
    'Senin',
    'Selasa',
    'Rabu',
    'Kamis',
    'Jumat',
    'Sabtu',
] as const;

// ── Bentuk aturan ──

const sundayWorkSchema = z
    .object({
        mode: z.enum(SUNDAY_WORK_MODES),
        /** Tanggal mulai berlaku (YYYY-MM-DD), supaya minggu lama tidak berubah. */
        effectiveFrom: z.iso.date().nullable(),
    })
    .refine((rule) => rule.mode !== 'DOUBLE' || rule.effectiveFrom !== null, {
        message: 'Tanggal mulai upah 2x hari Minggu wajib diisi',
        path: ['effectiveFrom'],
    });

export const weeklyPayrollPolicySchema = z.object({
    /** Hari pertama minggu gajian, mengikuti Date#getUTCDay (0 = Minggu … 6 = Sabtu). */
    weekStartDay: z.number().int().min(0).max(6),
    /**
     * Cut off khusus per minggu. Wajib dikirim saat menyimpan, supaya formulir lama
     * yang masih terbuka tidak menghapusnya diam-diam.
     */
    cutoffs: payCutoffsSchema,
    dailyWage: z.object({
        mode: z.enum(DAILY_WAGE_MODES),
        /** Dipakai hanya pada mode TOLERANCE. */
        toleranceMinutes: z.number().int().min(1).max(MAX_TOLERANCE_MINUTES),
    }),
    overtime: z.object({
        source: z.enum(OVERTIME_SOURCES),
        /** Aturan tersimpan lama tanpa kunci ini tetap valid dan memakai bawaan. */
        manualBasis: z.enum(MANUAL_OVERTIME_BASES).default('ATTENDANCE_CAPPED'),
        /**
         * Lembur sebesar ini atau kurang tidak dihitung; lebih dari ini dihitung
         * penuh. Berlaku juga untuk kolom lembur di rekap absensi. 0 = nonaktif.
         */
        toleranceMinutes: z
            .number()
            .int()
            .min(0)
            .max(MAX_OVERTIME_TOLERANCE_MINUTES)
            .default(0),
        /**
         * false: menit sebelum jam mulai shift tidak ikut dihitung lembur.
         * Aturan tersimpan lama tanpa kunci ini memakai bawaan (true).
         */
        earlyArrivalCountsAsOvertime: z.boolean().default(true),
    }),
    sundayWork: sundayWorkSchema,
    attendanceBonus: z.object({
        enabled: z.boolean(),
        /** Nominal standar untuk penerima tanpa nominal khusus. */
        defaultAmount: z.number().int().min(0).max(MAX_ATTENDANCE_BONUS_AMOUNT),
        minDaysPresent: z.number().int().min(1).max(DAYS_PER_WEEK),
        leaveRule: z.enum(BONUS_LEAVE_RULES),
        lateForfeits: z.boolean(),
        /**
         * true: libur perusahaan (selain hari Minggu) ikut dihitung sebagai hari
         * memenuhi syarat. Aturan tersimpan lama tanpa kunci ini memakai false.
         */
        holidayCountsAsPresent: z.boolean().default(false),
    }),
    bpjs: z.object({
        timing: z.enum(BPJS_TIMINGS),
    }),
    rounding: z.object({
        unit: z.union([
            z.literal(0),
            z.literal(100),
            z.literal(500),
            z.literal(1000),
        ]),
        direction: z.enum(ROUNDING_DIRECTIONS),
    }),
    pieceWork: z.object({
        /**
         * true: hasil produksi hanya dibayar di tanggal yang punya absensi hadir.
         * false: semua hasil produksi bertarif dibayar tanpa melihat absensi.
         * Aturan tersimpan lama tanpa bagian ini memakai bawaan (true).
         */
        requireAttendance: z.boolean(),
    }),
});

export type WeeklyPayrollPolicy = z.infer<typeof weeklyPayrollPolicySchema>;
export type WeeklyPayrollPolicySection = keyof WeeklyPayrollPolicy;
export type DailyWageMode = (typeof DAILY_WAGE_MODES)[number];
export type OvertimeSource = (typeof OVERTIME_SOURCES)[number];
export type ManualOvertimeBasis = (typeof MANUAL_OVERTIME_BASES)[number];
export type BonusLeaveRule = (typeof BONUS_LEAVE_RULES)[number];
export type BpjsTiming = (typeof BPJS_TIMINGS)[number];
export type RoundingDirection = (typeof ROUNDING_DIRECTIONS)[number];
export type SundayWorkMode = (typeof SUNDAY_WORK_MODES)[number];

function deepFreeze<T>(value: T): T {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

/** Perilaku sebelum aturan bisa dipilih. Jangan diubah tanpa migrasi data aturan. */
export const DEFAULT_WEEKLY_PAYROLL_POLICY: WeeklyPayrollPolicy = deepFreeze({
    weekStartDay: 1,
    cutoffs: [],
    dailyWage: { mode: 'PRORATA', toleranceMinutes: 15 },
    overtime: {
        source: 'AUTO',
        manualBasis: 'ATTENDANCE_CAPPED',
        toleranceMinutes: 0,
        earlyArrivalCountsAsOvertime: true,
    },
    sundayWork: { mode: 'NORMAL', effectiveFrom: null },
    attendanceBonus: {
        enabled: false,
        defaultAmount: 0,
        minDaysPresent: 6,
        leaveRule: 'STRICT',
        lateForfeits: false,
        holidayCountsAsPresent: false,
    },
    bpjs: { timing: 'MONTH_END_WEEK' },
    rounding: { unit: 0, direction: 'NEAREST' },
    pieceWork: { requireAttendance: true },
});

const POLICY_SECTIONS = Object.keys(
    weeklyPayrollPolicySchema.shape,
) as WeeklyPayrollPolicySection[];

export interface ParsedWeeklyPayrollPolicy {
    policy: WeeklyPayrollPolicy;
    /** Bagian yang tersimpan tetapi tidak valid, sehingga memakai bawaan. */
    invalidSections: WeeklyPayrollPolicySection[];
}

function parseStoredObject(raw: string): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

/**
 * Baca aturan tersimpan secara toleran, per bagian: bagian yang hilang (data
 * dari build lama) atau tidak dikenal (data dari build lebih baru saat rollback)
 * memakai bawaan tanpa menggugurkan bagian lain. Tidak pernah melempar error.
 */
export function parseWeeklyPayrollPolicyDetailed(
    raw: string | null | undefined,
): ParsedWeeklyPayrollPolicy {
    if (!raw) {
        return { policy: DEFAULT_WEEKLY_PAYROLL_POLICY, invalidSections: [] };
    }
    const stored = parseStoredObject(raw);
    if (!stored) {
        return {
            policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
            invalidSections: [...POLICY_SECTIONS],
        };
    }
    const sections = POLICY_SECTIONS.map((section) => {
        const fallback = {
            section,
            value: DEFAULT_WEEKLY_PAYROLL_POLICY[section],
        };
        if (!(section in stored)) return { ...fallback, invalid: false };
        const parsed = weeklyPayrollPolicySchema.shape[section].safeParse(
            stored[section],
        );
        return parsed.success
            ? { section, value: parsed.data, invalid: false }
            : { ...fallback, invalid: true };
    });
    return {
        policy: Object.fromEntries(
            sections.map(({ section, value }) => [section, value]),
        ) as WeeklyPayrollPolicy,
        invalidSections: sections
            .filter(({ invalid }) => invalid)
            .map(({ section }) => section),
    };
}

export function parseWeeklyPayrollPolicy(
    raw: string | null | undefined,
): WeeklyPayrollPolicy {
    return parseWeeklyPayrollPolicyDetailed(raw).policy;
}

// ── Konteks hitung ──

export interface WeeklyPayrollContext {
    policy: WeeklyPayrollPolicy;
    /** `attendance.lateGraceMinutes` milik tenant. */
    lateGraceMinutes: number;
    /** Tanggal hari ini (WIB) pada tengah malam UTC. */
    today: Date;
}

/** Aturan premi hadir satu periode: syarat hari bisa khusus karena cut off khusus. */
export function attendanceBonusRuleFor(
    policy: WeeklyPayrollPolicy,
    weekEnd: Date,
): WeeklyPayrollPolicy['attendanceBonus'] {
    const { own, previous } = cutoffsOfPeriod(weekEnd, policy);
    const minDaysPresent =
        own?.minDaysPresent ??
        previous?.nextMinDaysPresent ??
        policy.attendanceBonus.minDaysPresent;
    return { ...policy.attendanceBonus, minDaysPresent };
}

// ── Upah harian & lembur per record absensi ──

export interface DailyWageRecordInput {
    status: string;
    /** null bila belum ada jam pulang. */
    actualHours: number | null;
    plannedHours: number;
    standardDayHours: number;
    /** Snapshot tarif harian pada record absensi. */
    dailyRate: number;
    /** dailyEarnings tersimpan di record absensi (prorata jam). */
    storedDailyEarnings: number;
    /** Sesi kedua di tanggal yang sama: selalu dibayar sesuai jam kerjanya. */
    isOvertimeShift: boolean;
}

function isPayableShift(record: DailyWageRecordInput): boolean {
    return (
        record.status === 'PRESENT' &&
        record.actualHours !== null &&
        record.actualHours > 0 &&
        record.actualHours <= MAX_PAID_SHIFT_HOURS &&
        record.dailyRate > 0 &&
        record.plannedHours > 0 &&
        record.standardDayHours > 0
    );
}

/**
 * Upah harian satu record menurut aturan. Tidak pernah di bawah nilai tersimpan
 * dan tidak pernah di atas upah satu shift penuh (tarif × jam rencana ÷ jam standar).
 * Hanya shift pertama di tanggal itu yang bisa dinaikkan ke upah penuh: sesi kedua
 * (isOvertimeShift) menyimpan jam rencana dan tarif yang sama, jadi bila ikut
 * dinaikkan satu hari akan dibayar dua shift penuh.
 */
export function resolveDailyWage(
    record: DailyWageRecordInput,
    rule: WeeklyPayrollPolicy['dailyWage'],
): number {
    const stored = record.storedDailyEarnings;
    if (
        rule.mode === 'PRORATA' ||
        record.isOvertimeShift ||
        !isPayableShift(record)
    ) {
        return stored;
    }

    const fullShiftWage = round2(
        (record.dailyRate * record.plannedHours) / record.standardDayHours,
    );
    if (fullShiftWage <= stored) return stored;
    if (rule.mode === 'FULL_DAY') return fullShiftWage;

    const shortfallMinutes = Math.round(
        (record.plannedHours - (record.actualHours ?? 0)) * MINUTES_PER_HOUR,
    );
    return shortfallMinutes <= rule.toleranceMinutes ? fullShiftWage : stored;
}

export function resolveOvertimePay(
    storedOvertimeEarnings: number,
    rule: WeeklyPayrollPolicy['overtime'],
): number {
    // MANUAL dihitung per tanggal di payroll-service (allocateManualOvertime).
    return rule.source === 'AUTO' ? storedOvertimeEarnings : 0;
}

// ── Premi hadir ──

/** Status satu tanggal dalam minggu gajian (lihat weekly-payroll-days.ts). */
export type WeeklyDayStatus =
    | 'PRESENT'
    | 'PAID_LEAVE'
    | 'UNPAID_LEAVE'
    | 'LEAVE'
    | 'ABSENT'
    | 'HOLIDAY'
    | 'NO_RECORD'
    | 'UPCOMING';

export type AttendanceBonusStatus =
    | 'DISABLED'
    | 'NOT_RECIPIENT'
    | 'NOT_MET'
    | 'FORFEITED_LATE'
    | 'EARNED';

export interface AttendanceBonusDayInput {
    /** YYYY-MM-DD. */
    date: string;
    status: WeeklyDayStatus;
    /** Diisi untuk hari libur: izin yang dihitung hadir tetap dihitung. */
    statusWithoutHoliday?: WeeklyDayStatus;
    isLate: boolean;
}

export interface AttendanceBonusInput {
    rule: WeeklyPayrollPolicy['attendanceBonus'];
    payType: 'DAILY' | 'PIECE' | 'MONTHLY';
    /** null = bukan penerima; amount null = ikut nominal standar. */
    recipient: { amount: number | null } | null;
    days: readonly AttendanceBonusDayInput[];
}

export interface AttendanceBonusResult {
    amount: number;
    status: AttendanceBonusStatus;
    /** Jumlah hari yang dihitung hadir menurut aturan izin. */
    qualifyingDays: number;
}

const QUALIFYING_STATUSES: Record<BonusLeaveRule, readonly WeeklyDayStatus[]> =
    {
        STRICT: ['PRESENT'],
        PAID_LEAVE_COUNTS: ['PRESENT', 'PAID_LEAVE'],
        APPROVED_LEAVE_COUNTS: ['PRESENT', 'PAID_LEAVE', 'UNPAID_LEAVE'],
    };

/**
 * Hari yang memenuhi syarat premi, tiap tanggal paling banyak sekali. Izin yang
 * dihitung hadir tetap dihitung walau jatuh di hari libur. Libur perusahaan
 * dihitung bila pilihannya aktif: bukan hari Minggu, dan hanya bila minggu itu
 * ada minimal satu hari masuk kerja.
 */
function countQualifyingDays(
    rule: WeeklyPayrollPolicy['attendanceBonus'],
    days: readonly AttendanceBonusDayInput[],
): number {
    const counted = QUALIFYING_STATUSES[rule.leaveRule];
    const isHolidayCounted =
        rule.holidayCountsAsPresent &&
        days.some((day) => day.status === 'PRESENT');
    return days.filter(
        (day) =>
            counted.includes(day.statusWithoutHoliday ?? day.status) ||
            (isHolidayCounted &&
                day.status === 'HOLIDAY' &&
                !isSundayDateKey(day.date)),
    ).length;
}

export function evaluateAttendanceBonus(
    input: AttendanceBonusInput,
): AttendanceBonusResult {
    const { rule, recipient, days } = input;
    const qualifyingDays = countQualifyingDays(rule, days);
    const none = (status: AttendanceBonusStatus): AttendanceBonusResult => ({
        amount: 0,
        status,
        qualifyingDays,
    });

    if (!rule.enabled) return none('DISABLED');
    const amount = recipient ? (recipient.amount ?? rule.defaultAmount) : 0;
    if (input.payType === 'MONTHLY' || !(amount > 0)) {
        return none('NOT_RECIPIENT');
    }
    if (qualifyingDays < rule.minDaysPresent) return none('NOT_MET');
    const hasLateDay = days.some(
        (day) => day.status === 'PRESENT' && day.isLate,
    );
    if (rule.lateForfeits && hasLateDay) return none('FORFEITED_LATE');
    return { amount: round2(amount), status: 'EARNED', qualifyingDays };
}

// ── BPJS ──

export interface WeeklyBpjsInput {
    timing: BpjsTiming;
    /** Potongan BPJS karyawan per bulan (master). */
    monthlyAmount: number;
    weekStart: Date;
    weekEnd: Date;
}

/**
 * Bagian BPJS untuk satu minggu gajian.
 * - MONTH_END_WEEK: penuh di minggu yang memuat hari terakhir bulan.
 * - SECOND_WEEK: penuh di minggu kedua yang berakhir di bulan itu (tanggal 8–14).
 * - EVERY_WEEK: seperempat di empat minggu pertama yang berakhir di bulan itu;
 *   bagian keempat menutup selisih pembulatan, minggu kelima tidak dipotong.
 */
export function resolveWeeklyBpjs(input: WeeklyBpjsInput): {
    amount: number;
    isBpjsWeek: boolean;
} {
    // Nilai master dipakai apa adanya (tanpa dipaksa ≥ 0), sama dengan hitungan
    // sebelum ada aturan dan dengan rekap BPJS. Nilai yang bukan angka dianggap 0
    // supaya gaji bersih tidak ikut menjadi NaN.
    const monthly = Number.isFinite(input.monthlyAmount)
        ? round2(input.monthlyAmount)
        : 0;
    if (input.timing === 'MONTH_END_WEEK') {
        const isBpjsWeek = isLastWeekOfMonth(input.weekStart, input.weekEnd);
        return { amount: isBpjsWeek ? monthly : 0, isBpjsWeek };
    }
    const occurrence = Math.ceil(input.weekEnd.getUTCDate() / DAYS_PER_WEEK);
    if (input.timing === 'SECOND_WEEK') {
        const isBpjsWeek = occurrence === BPJS_SECOND_WEEK;
        return { amount: isBpjsWeek ? monthly : 0, isBpjsWeek };
    }
    if (occurrence > BPJS_WEEKLY_PARTS) return { amount: 0, isBpjsWeek: false };
    const part = round2(monthly / BPJS_WEEKLY_PARTS);
    const amount =
        occurrence < BPJS_WEEKLY_PARTS
            ? part
            : round2(monthly - part * (BPJS_WEEKLY_PARTS - 1));
    return { amount, isBpjsWeek: true };
}

export interface PeriodBpjsInput {
    policy: WeeklyPayrollPolicy;
    monthlyAmount: number;
    weekStart: Date;
    weekEnd: Date;
}

/**
 * BPJS satu periode gaji. Bagiannya ditentukan minggu biasanya, bukan periode yang
 * dipendekkan, supaya cut off khusus tidak membuat iuran terlewat atau dobel. HRD
 * bisa memindahkannya ke periode berikutnya.
 */
export function resolvePeriodBpjs({
    policy,
    monthlyAmount,
    weekStart,
    weekEnd,
}: PeriodBpjsInput): { amount: number; isBpjsWeek: boolean } {
    const { timing } = policy.bpjs;
    if (policy.cutoffs.length === 0) {
        return resolveWeeklyBpjs({ timing, monthlyAmount, weekStart, weekEnd });
    }
    const { own, previous, regularWeek, previousRegularWeek } = cutoffsOfPeriod(
        weekEnd,
        policy,
    );
    const weeks = [
        ...(previous?.bpjs === 'NEXT_PERIOD' ? [previousRegularWeek] : []),
        ...(own?.bpjs === 'NEXT_PERIOD' ? [] : [regularWeek]),
    ];
    const shares = weeks.map((week) =>
        resolveWeeklyBpjs({ timing, monthlyAmount, ...week }),
    );
    return {
        amount: round2(shares.reduce((total, s) => total + s.amount, 0)),
        isBpjsWeek: shares.some((s) => s.isBpjsWeek),
    };
}

// ── Pembulatan ──

/** Bulatkan total (sebelum potongan) ke kelipatan yang dipilih. */
export function applyGrossRounding(
    amount: number,
    rule: WeeklyPayrollPolicy['rounding'],
): { rounded: number; adjustment: number } {
    const base = round2(amount);
    if (rule.unit === 0 || base <= 0) return { rounded: base, adjustment: 0 };
    const steps = Math.round(base * CENTS) / (rule.unit * CENTS);
    const roundedSteps =
        rule.direction === 'UP'
            ? Math.ceil(steps)
            : rule.direction === 'DOWN'
              ? Math.floor(steps)
              : Math.round(steps);
    const rounded = roundedSteps * rule.unit;
    return { rounded, adjustment: round2(rounded - base) };
}

// ── Ringkasan untuk manusia (audit log, keterangan halaman) ──

const policyDateFormat = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

/** `isoDate` = YYYY-MM-DD, mis. "13 Jul 2026". */
export function formatPolicyDate(isoDate: string): string {
    return policyDateFormat.format(new Date(isoDate + 'T00:00:00.000Z'));
}

function describeSundayWork(rule: WeeklyPayrollPolicy['sundayWork']): string[] {
    if (rule.mode !== 'DOUBLE') return [];
    const since = rule.effectiveFrom
        ? `sejak ${formatPolicyDate(rule.effectiveFrom)}`
        : '(tanggal mulai belum diisi)';
    return [
        `Kerja hari Minggu ${since} dibayar 2x upah harian (lembur tidak dikali dua)`,
    ];
}

const formatRupiah = (n: number) =>
    `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)}`;

const LEAVE_RULE_TEXT: Record<BonusLeaveRule, string> = {
    STRICT: 'izin, cuti, dan sakit tidak dihitung hadir',
    PAID_LEAVE_COUNTS: 'cuti dan sakit dihitung hadir',
    APPROVED_LEAVE_COUNTS: 'semua izin yang disetujui dihitung hadir',
};

function describeDailyWage(rule: WeeklyPayrollPolicy['dailyWage']): string {
    if (rule.mode === 'FULL_DAY')
        return 'Upah harian selalu penuh selama hadir';
    if (rule.mode === 'TOLERANCE') {
        return `Upah harian tetap penuh bila kekurangan jam paling banyak ${rule.toleranceMinutes} menit`;
    }
    return 'Upah harian dihitung sesuai jam kerja';
}

function describePieceWork(rule: WeeklyPayrollPolicy['pieceWork']): string {
    return rule.requireAttendance
        ? 'Borongan dibayar hanya bila ada absensi hadir di tanggal produksi'
        : 'Borongan dibayar sesuai hasil produksi, tanpa melihat absensi';
}

function describeOvertimeSource(rule: WeeklyPayrollPolicy['overtime']): string {
    if (rule.source === 'NONE') return 'Lembur tidak dihitung otomatis';
    if (rule.source === 'AUTO')
        return 'Lembur dihitung otomatis dari jam absensi';
    return rule.manualBasis === 'APPROVED_HOURS'
        ? 'Lembur dibayar sesuai jam yang disetujui HRD'
        : 'Lembur hanya yang disetujui HRD, paling banyak sebesar jam lembur di absensi';
}

function describeOvertime(rule: WeeklyPayrollPolicy['overtime']): string {
    const tolerance =
        rule.toleranceMinutes > 0
            ? `; lembur sampai ${rule.toleranceMinutes} menit tidak dihitung`
            : '';
    const earlyArrival = rule.earlyArrivalCountsAsOvertime
        ? ''
        : '; datang lebih awal tidak dihitung lembur';
    return `${describeOvertimeSource(rule)}${tolerance}${earlyArrival}`;
}

function describeAttendanceBonus(
    rule: WeeklyPayrollPolicy['attendanceBonus'],
): string {
    if (!rule.enabled) return 'Premi hadir tidak aktif';
    const late = rule.lateForfeits
        ? 'telat menghanguskan'
        : 'telat tidak menghanguskan';
    const holiday = rule.holidayCountsAsPresent
        ? '; libur perusahaan dihitung hadir, kecuali yang jatuh di hari Minggu'
        : '';
    return `Premi hadir ${formatRupiah(rule.defaultAmount)} bila hadir minimal ${rule.minDaysPresent} hari (${LEAVE_RULE_TEXT[rule.leaveRule]}; ${late}${holiday})`;
}

function describeRounding(rule: WeeklyPayrollPolicy['rounding']): string {
    if (rule.unit === 0) return 'Total tidak dibulatkan';
    const unit = formatRupiah(rule.unit);
    if (rule.direction === 'UP') {
        return `Total dibulatkan ke atas ke kelipatan ${unit}`;
    }
    if (rule.direction === 'DOWN') {
        return `Total dibulatkan ke bawah ke kelipatan ${unit}`;
    }
    return `Total dibulatkan ke kelipatan ${unit} terdekat`;
}

/** Nama hari awal dan akhir minggu gajian, mis. "Jumat–Kamis". */
export function describePayWeek(weekStartDay: number): string {
    const start = DAY_NAMES[weekStartDay] ?? DAY_NAMES[1];
    const end =
        DAY_NAMES[(weekStartDay + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK] ??
        DAY_NAMES[0];
    return `${start}–${end}`;
}

/** Nama bagian aturan untuk judul formulir dan pesan "bagian tidak terbaca". */
export const WEEKLY_PAYROLL_SECTION_LABELS: Record<
    WeeklyPayrollPolicySection,
    string
> = {
    weekStartDay: 'Minggu gajian',
    cutoffs: 'Cut off khusus',
    dailyWage: 'Upah harian',
    overtime: 'Lembur',
    sundayWork: 'Kerja hari Minggu',
    attendanceBonus: 'Premi hadir',
    bpjs: 'Potongan BPJS',
    rounding: 'Pembulatan total',
    pieceWork: 'Upah borongan',
};

/** Alasan premi hadir tidak diterima minggu itu; null bila diterima atau bukan penerima. */
export function describeAttendanceBonusShortfall(
    status: AttendanceBonusStatus,
): string | null {
    if (status === 'FORFEITED_LATE') return 'Hangus karena telat';
    if (status === 'NOT_MET') return 'Syarat hadir belum terpenuhi';
    return null;
}

const BPJS_TIMING_TEXT: Record<BpjsTiming, string> = {
    MONTH_END_WEEK:
        'BPJS dipotong sebulan sekali di minggu yang memuat akhir bulan',
    SECOND_WEEK:
        'BPJS dipotong sebulan sekali di minggu gajian kedua (berakhir tanggal 8–14)',
    EVERY_WEEK: 'BPJS dipotong seperempat tiap minggu, empat kali sebulan',
};

/** Kalimat aturan waktu potong BPJS untuk ringkasan aturan dan layar gaji mingguan. */
export function describeBpjsTiming(timing: BpjsTiming): string {
    return BPJS_TIMING_TEXT[timing];
}

function describeCutoffs(cutoffs: readonly PayCutoff[]): string[] {
    if (cutoffs.length === 0) return [];
    const dates = [...cutoffs]
        .sort((a, b) => (a.cutoffDate < b.cutoffDate ? 1 : -1))
        .map((c) => formatPolicyDate(c.cutoffDate));
    return [`Cut off khusus: ${dates.join(', ')}`];
}

/**
 * Hal yang berbeda di satu periode karena cut off khusus (periode itu sendiri atau
 * periode sesudahnya); kosong untuk periode biasa.
 */
export function describePeriodCutoff(
    policy: WeeklyPayrollPolicy,
    weekEnd: Date,
): string[] {
    const { own, previous } = cutoffsOfPeriod(weekEnd, policy);
    if (!own && !previous) return [];
    const minDays = attendanceBonusRuleFor(policy, weekEnd).minDaysPresent;
    return [
        ...(own
            ? [
                  `Cut off khusus ${formatPolicyDate(own.cutoffDate)}; hari sesudahnya ikut periode berikutnya`,
              ]
            : []),
        ...(previous
            ? [
                  `Memuat sisa hari setelah cut off khusus ${formatPolicyDate(previous.cutoffDate)}`,
              ]
            : []),
        ...(policy.attendanceBonus.enabled
            ? [`Premi hadir periode ini bila hadir minimal ${minDays} hari`]
            : []),
        ...(own?.bpjs === 'NEXT_PERIOD'
            ? ['Potongan BPJS minggu ini dipindah ke periode berikutnya']
            : []),
        ...(previous?.bpjs === 'NEXT_PERIOD'
            ? ['Termasuk potongan BPJS yang dipindah dari periode sebelumnya']
            : []),
    ];
}

/** Satu kalimat per aturan, urutannya tetap. */
export function describeWeeklyPayrollPolicy(
    policy: WeeklyPayrollPolicy,
): string[] {
    return [
        `Minggu gajian ${describePayWeek(policy.weekStartDay)}`,
        ...describeCutoffs(policy.cutoffs),
        describeDailyWage(policy.dailyWage),
        describeOvertime(policy.overtime),
        ...describeSundayWork(policy.sundayWork),
        describePieceWork(policy.pieceWork),
        describeAttendanceBonus(policy.attendanceBonus),
        describeBpjsTiming(policy.bpjs.timing),
        describeRounding(policy.rounding),
    ];
}
