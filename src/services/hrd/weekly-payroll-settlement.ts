/**
 * Penutup hitungan gaji mingguan: premi hadir, pembulatan, BPJS, gaji diterima.
 *
 * Murni, tanpa DB. Urutannya mengikuti slip HRD:
 *   upah kerja + premi hadir → dibulatkan → dikurangi potongan.
 * Dengan aturan bawaan hasilnya sama dengan hitungan lama
 * (netPay = upah kerja − BPJS di minggu yang memuat akhir bulan).
 */

import { round2 } from './payroll-monthly-math';
import {
    applyGrossRounding,
    evaluateAttendanceBonus,
    resolveWeeklyBpjs,
    type AttendanceBonusDayInput,
    type AttendanceBonusStatus,
    type WeeklyPayrollPolicy,
} from './weekly-payroll-policy';

export interface WeeklySettlementInput {
    policy: WeeklyPayrollPolicy;
    payType: 'DAILY' | 'PIECE' | 'MONTHLY';
    /** Upah kerja minggu ini (harian + lembur, atau borongan), belum dibulatkan. */
    workEarnings: number;
    days: readonly AttendanceBonusDayInput[];
    /** null = bukan penerima premi hadir. */
    bonusRecipient: { amount: number | null } | null;
    isBpjsParticipant: boolean;
    /** Potongan BPJS karyawan per bulan (master). */
    monthlyBpjsDeduction: number;
    weekStart: Date;
    weekEnd: Date;
}

export interface WeeklySettlement {
    attendanceBonus: number;
    attendanceBonusStatus: AttendanceBonusStatus;
    /** Upah kerja + premi hadir, setelah pembulatan. */
    grossPay: number;
    roundingAdjustment: number;
    bpjsDeduction: number;
    /** Minggu ini memuat potongan BPJS menurut aturan waktu potong. */
    isBpjsWeek: boolean;
    netPay: number;
}

export function settleWeeklyPay(
    input: WeeklySettlementInput,
): WeeklySettlement {
    // Karyawan bulanan digaji lewat slip bulanan: tanpa premi, pembulatan, atau BPJS mingguan.
    const isWeeklyPaid = input.payType !== 'MONTHLY';
    const bonus = evaluateAttendanceBonus({
        rule: input.policy.attendanceBonus,
        payType: input.payType,
        recipient: input.bonusRecipient,
        days: input.days,
    });
    const bpjs = resolveWeeklyBpjs({
        timing: input.policy.bpjs.timing,
        monthlyAmount:
            isWeeklyPaid && input.isBpjsParticipant
                ? input.monthlyBpjsDeduction
                : 0,
        weekStart: input.weekStart,
        weekEnd: input.weekEnd,
    });
    const rounding = isWeeklyPaid
        ? applyGrossRounding(
              input.workEarnings + bonus.amount,
              input.policy.rounding,
          )
        : { rounded: round2(input.workEarnings), adjustment: 0 };

    return {
        attendanceBonus: bonus.amount,
        attendanceBonusStatus: bonus.status,
        grossPay: rounding.rounded,
        roundingAdjustment: rounding.adjustment,
        bpjsDeduction: bpjs.amount,
        isBpjsWeek: bpjs.isBpjsWeek,
        netPay: round2(
            input.workEarnings +
                bonus.amount +
                rounding.adjustment -
                bpjs.amount,
        ),
    };
}
