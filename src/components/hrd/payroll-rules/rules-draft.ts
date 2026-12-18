/**
 * Draf formulir aturan gaji mingguan. Angka yang diketik disimpan sebagai teks
 * supaya kolom boleh dikosongkan saat mengetik; diubah ke aturan saat disimpan.
 */

import {
    MAX_OVERTIME_TOLERANCE_MINUTES,
    MAX_TOLERANCE_MINUTES,
    describePayWeek,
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
            error: `Isi batas lembur yang tidak dihitung dengan angka ${MIN_OVERTIME_TOLERANCE_MINUTES}–${MAX_OVERTIME_TOLERANCE_MINUTES} menit`,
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
    return {
        ok: true,
        policy: {
            ...policy,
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
    return JSON.stringify(draft) !== JSON.stringify(toDraft(saved));
}

/**
 * Perubahan yang menggeser batas minggu atau jadwal potongan, sehingga minggu
 * yang sudah dibayar ikut terhitung ulang. Dipakai untuk meminta konfirmasi
 * sebelum menyimpan; kosong bila tidak ada perubahan semacam itu.
 */
export function describeRetroactiveChanges(
    saved: WeeklyPayrollPolicy,
    next: WeeklyPayrollPolicy,
): string[] {
    const weekChange =
        next.weekStartDay === saved.weekStartDay
            ? []
            : [
                  `Minggu gajian berubah dari ${describePayWeek(saved.weekStartDay)} menjadi ${describePayWeek(next.weekStartDay)}. Hari yang sudah dibayar di minggu lama bisa terhitung lagi di minggu baru.`,
              ];
    const bpjsChange =
        next.bpjs.timing === saved.bpjs.timing
            ? []
            : [
                  'Waktu potong BPJS berubah. Potongan bulan berjalan dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.',
              ];
    const pieceWorkChange =
        next.pieceWork.requireAttendance === saved.pieceWork.requireAttendance
            ? []
            : [
                  'Aturan upah borongan berubah. Upah borongan dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.',
              ];
    const overtimeChange =
        next.overtime.toleranceMinutes === saved.overtime.toleranceMinutes &&
        next.overtime.earlyArrivalCountsAsOvertime ===
            saved.overtime.earlyArrivalCountsAsOvertime
            ? []
            : [
                  'Aturan hitung lembur berubah. Jam lembur di rekap absensi dan upah lembur (aturan Otomatis / batas jam absensi) dihitung ulang, termasuk di minggu yang sudah dibayar.',
              ];
    return [
        ...weekChange,
        ...bpjsChange,
        ...pieceWorkChange,
        ...overtimeChange,
    ];
}
