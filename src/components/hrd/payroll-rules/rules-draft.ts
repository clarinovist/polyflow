/**
 * Draf formulir aturan gaji mingguan. Angka yang diketik disimpan sebagai teks
 * supaya kolom boleh dikosongkan saat mengetik; diubah ke aturan saat disimpan.
 */

import { todayWibDateString } from '@/services/hrd/shift-window';
import { payWeekFor, type PayPeriodRules } from '@/services/hrd/pay-period';
import {
    MAX_OVERTIME_TOLERANCE_MINUTES,
    MAX_TOLERANCE_MINUTES,
    describePayWeek,
    formatPolicyDate,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';

const MIN_TOLERANCE_MINUTES = 1;
const MIN_OVERTIME_TOLERANCE_MINUTES = 0;
const MIN_DAYS_PRESENT = 1;
const MAX_DAYS_PRESENT = 7;

export interface RulesDraft {
    policy: WeeklyPayrollPolicy;
    toleranceMinutes: string;
    overtimeToleranceMinutes: string;
    minDaysPresent: string;
}

export type DraftResult =
    | { ok: true; policy: WeeklyPayrollPolicy }
    | { ok: false; error: string };

export function toDraft(policy: WeeklyPayrollPolicy): RulesDraft {
    return {
        policy,
        toleranceMinutes: String(policy.dailyWage.toleranceMinutes),
        overtimeToleranceMinutes: String(policy.overtime.toleranceMinutes),
        minDaysPresent: String(policy.attendanceBonus.minDaysPresent),
    };
}

/** Hari pertama minggu gajian yang sedang berjalan (YYYY-MM-DD, WIB). */
export function currentPayWeekStart(
    rules: PayPeriodRules,
    today: string = todayWibDateString(),
): string {
    return payWeekFor(new Date(today + 'T00:00:00.000Z'), rules)
        .weekStart.toISOString()
        .slice(0, 10);
}

/**
 * Tanggal mulai hanya berarti selama 2x dipakai. Dibuang saat disimpan supaya
 * saat dinyalakan lagi tidak diam-diam berlaku mundur ke tanggal lama.
 */
function normalizeSundayWork(
    rule: WeeklyPayrollPolicy['sundayWork'],
): WeeklyPayrollPolicy['sundayWork'] {
    return rule.mode === 'DOUBLE' ? rule : { ...rule, effectiveFrom: null };
}

export function parseIntegerInRange(
    text: string,
    min: number,
    max: number,
): number | null {
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return value >= min && value <= max ? value : null;
}

/**
 * Aturan dari draf. Angka hanya wajib valid bila pilihannya sedang dipakai;
 * selain itu nilai tersimpan terakhir dipertahankan.
 */
export function policyFromDraft(draft: RulesDraft): DraftResult {
    const { policy } = draft;
    const toleranceMinutes = parseIntegerInRange(
        draft.toleranceMinutes,
        MIN_TOLERANCE_MINUTES,
        MAX_TOLERANCE_MINUTES,
    );
    if (policy.dailyWage.mode === 'TOLERANCE' && toleranceMinutes === null) {
        return {
            ok: false,
            error: `Isi toleransi upah harian dengan angka ${MIN_TOLERANCE_MINUTES}–${MAX_TOLERANCE_MINUTES} menit`,
        };
    }
    const overtimeToleranceMinutes = parseIntegerInRange(
        draft.overtimeToleranceMinutes,
        MIN_OVERTIME_TOLERANCE_MINUTES,
        MAX_OVERTIME_TOLERANCE_MINUTES,
    );
    if (overtimeToleranceMinutes === null) {
        return {
            ok: false,
            error: `Isi toleransi lembur dengan angka ${MIN_OVERTIME_TOLERANCE_MINUTES}–${MAX_OVERTIME_TOLERANCE_MINUTES} menit`,
        };
    }
    const minDaysPresent = parseIntegerInRange(
        draft.minDaysPresent,
        MIN_DAYS_PRESENT,
        MAX_DAYS_PRESENT,
    );
    if (policy.attendanceBonus.enabled && minDaysPresent === null) {
        return {
            ok: false,
            error: `Isi minimal hari hadir dengan angka ${MIN_DAYS_PRESENT}–${MAX_DAYS_PRESENT}`,
        };
    }
    const { mode, effectiveFrom } = policy.sundayWork;
    if (mode === 'DOUBLE' && !effectiveFrom) {
        return { ok: false, error: 'Isi tanggal mulai upah 2x hari Minggu' };
    }
    return {
        ok: true,
        policy: {
            ...policy,
            sundayWork: normalizeSundayWork(policy.sundayWork),
            dailyWage: {
                ...policy.dailyWage,
                toleranceMinutes:
                    toleranceMinutes ?? policy.dailyWage.toleranceMinutes,
            },
            overtime: {
                ...policy.overtime,
                toleranceMinutes: overtimeToleranceMinutes,
            },
            attendanceBonus: {
                ...policy.attendanceBonus,
                minDaysPresent:
                    minDaysPresent ?? policy.attendanceBonus.minDaysPresent,
            },
        },
    };
}

export function isDraftChanged(
    draft: RulesDraft,
    saved: WeeklyPayrollPolicy,
): boolean {
    // Isian tanggal yang tersisa setelah 2x dimatikan lagi bukan perubahan.
    const comparable = (value: RulesDraft) =>
        JSON.stringify({
            ...value,
            policy: {
                ...value.policy,
                sundayWork: normalizeSundayWork(value.policy.sundayWork),
            },
        });
    return comparable(draft) !== comparable(toDraft(saved));
}

const RECALCULATED_NOTE = 'termasuk di minggu yang sudah dibayar';

type Policy = WeeklyPayrollPolicy;

/** Apakah cara hitung lembur dari absensi (toleransi, datang awal) berubah. */
function isOvertimeHoursRuleChanged(saved: Policy, next: Policy): boolean {
    return (
        saved.overtime.toleranceMinutes !== next.overtime.toleranceMinutes ||
        saved.overtime.earlyArrivalCountsAsOvertime !==
            next.overtime.earlyArrivalCountsAsOvertime
    );
}

/** Dasar MANUAL hanya berarti bila sumber lembur MANUAL. */
function isOvertimeSourceChanged(saved: Policy, next: Policy): boolean {
    if (saved.overtime.source !== next.overtime.source) return true;
    return (
        next.overtime.source === 'MANUAL' &&
        saved.overtime.manualBasis !== next.overtime.manualBasis
    );
}

/** Toleransi hanya berarti pada mode TOLERANCE. */
function isDailyWageChanged(saved: Policy, next: Policy): boolean {
    if (saved.dailyWage.mode !== next.dailyWage.mode) return true;
    return (
        next.dailyWage.mode === 'TOLERANCE' &&
        saved.dailyWage.toleranceMinutes !== next.dailyWage.toleranceMinutes
    );
}

/** Pilihan di bawah saklar "aktif" hanya berarti bila premi hadir aktif. */
function isAttendanceBonusChanged(saved: Policy, next: Policy): boolean {
    const before = saved.attendanceBonus;
    const after = next.attendanceBonus;
    if (before.enabled !== after.enabled) return true;
    if (!after.enabled) return false;
    return (
        before.defaultAmount !== after.defaultAmount ||
        before.minDaysPresent !== after.minDaysPresent ||
        before.leaveRule !== after.leaveRule ||
        before.lateForfeits !== after.lateForfeits ||
        before.holidayCountsAsPresent !== after.holidayCountsAsPresent
    );
}

/** Arah pembulatan hanya berarti bila total dibulatkan. */
function isRoundingChanged(saved: Policy, next: Policy): boolean {
    if (saved.rounding.unit !== next.rounding.unit) return true;
    return (
        next.rounding.unit !== 0 &&
        saved.rounding.direction !== next.rounding.direction
    );
}

function doubleSince(policy: Policy): string | null {
    const { mode, effectiveFrom } = policy.sundayWork;
    return mode === 'DOUBLE' ? effectiveFrom : null;
}

/** Minggu 2x punya tanggal mulai: dampaknya hanya sejak tanggal paling awal. */
function sundayWorkChangeLines(saved: Policy, next: Policy): string[] {
    const before = doubleSince(saved);
    const after = doubleSince(next);
    if (before === after) return [];
    const [since] = [before, after]
        .filter((date): date is string => date !== null)
        .sort();
    return [
        `Upah kerja hari Minggu berubah. Hari Minggu sejak ${formatPolicyDate(since)} dihitung ulang, termasuk yang sudah dibayar sejak tanggal itu.`,
    ];
}

/** Tanggal cut off khusus yang ditambah, dihapus, atau diubah isinya. */
function changedCutoffDates(saved: Policy, next: Policy): string[] {
    const asText = (policy: Policy) =>
        new Map(policy.cutoffs.map((c) => [c.cutoffDate, JSON.stringify(c)]));
    const before = asText(saved);
    const after = asText(next);
    return [...new Set([...before.keys(), ...after.keys()])]
        .filter((date) => before.get(date) !== after.get(date))
        .sort();
}

function cutoffChangeLines(saved: Policy, next: Policy): string[] {
    const dates = changedCutoffDates(saved, next).map(formatPolicyDate);
    if (dates.length === 0) return [];
    return [
        `Cut off khusus berubah (${dates.join(', ')}). Gaji di periode itu dan periode sesudahnya dihitung ulang, ${RECALCULATED_NOTE}.`,
    ];
}

function lineWhen(isChanged: boolean, line: string): string[] {
    return isChanged ? [line] : [];
}

/**
 * Dampak perubahan aturan pada minggu yang sudah dibayar. Aturan dipakai di semua
 * rekap yang dibuka, jadi setiap bagian yang berubah menghasilkan satu baris
 * (lembur bisa dua: sumber/dasar upah, dan cara hitung jam). Dipakai untuk meminta
 * konfirmasi sebelum menyimpan; kosong bila tidak ada bagian yang berubah.
 */
export function describeRetroactiveChanges(
    saved: Policy,
    next: Policy,
): string[] {
    return [
        ...lineWhen(
            next.weekStartDay !== saved.weekStartDay,
            `Minggu gajian berubah dari ${describePayWeek(saved.weekStartDay)} menjadi ${describePayWeek(next.weekStartDay)}. Hari yang sudah dibayar di minggu lama bisa terhitung lagi di minggu baru.`,
        ),
        ...cutoffChangeLines(saved, next),
        ...lineWhen(
            next.bpjs.timing !== saved.bpjs.timing,
            'Waktu potong BPJS berubah. Potongan bulan berjalan dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.',
        ),
        ...lineWhen(
            next.pieceWork.requireAttendance !==
                saved.pieceWork.requireAttendance,
            'Aturan upah borongan berubah. Upah borongan dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.',
        ),
        ...lineWhen(
            isOvertimeHoursRuleChanged(saved, next),
            'Aturan hitung lembur berubah. Jam lembur di rekap absensi dan upah lembur (aturan Otomatis / batas jam absensi) dihitung ulang, termasuk di minggu yang sudah dibayar.',
        ),
        ...lineWhen(
            isOvertimeSourceChanged(saved, next),
            `Sumber atau dasar upah lembur berubah. Upah lembur dihitung ulang dengan cara baru, ${RECALCULATED_NOTE}.`,
        ),
        ...lineWhen(
            isDailyWageChanged(saved, next),
            `Cara hitung upah harian berubah. Upah harian dihitung ulang dengan cara baru, ${RECALCULATED_NOTE}.`,
        ),
        ...sundayWorkChangeLines(saved, next),
        ...lineWhen(
            isAttendanceBonusChanged(saved, next),
            `Aturan premi hadir berubah. Premi hadir dihitung ulang dengan cara baru, ${RECALCULATED_NOTE}.`,
        ),
        ...lineWhen(
            isRoundingChanged(saved, next),
            'Aturan pembulatan berubah. Gaji minggu yang sudah dibayar ikut dihitung ulang.',
        ),
    ];
}
