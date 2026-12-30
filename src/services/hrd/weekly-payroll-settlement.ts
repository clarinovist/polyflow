/**
 * Penutup hitungan gaji mingguan: premi hadir, pembulatan, BPJS, kasbon, gaji diterima.
 *
 * Murni, tanpa DB. Urutannya mengikuti slip HRD:
 *   upah kerja + premi hadir → dibulatkan → dikurangi potongan.
 * Dengan aturan bawaan hasilnya sama dengan hitungan lama
 * (netPay = upah kerja − BPJS di minggu yang memuat akhir bulan).
 */

import { round2 } from './payroll-monthly-math';
import {
    applyGrossRounding,
    attendanceBonusRuleFor,
    evaluateAttendanceBonus,
    resolvePeriodBpjs,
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
    /** Potongan kasbon yang sudah dicatat HRD untuk minggu ini. */
    loanDeduction: number;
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
    loanDeduction: number;
    /** grossPay − bpjsDeduction − loanDeduction. */
    netPay: number;
}

export function settleWeeklyPay(
    input: WeeklySettlementInput,
): WeeklySettlement {
    // Karyawan bulanan digaji lewat slip bulanan: tanpa premi, pembulatan, BPJS, atau kasbon mingguan.
    const isWeeklyPaid = input.payType !== 'MONTHLY';
    const loanDeduction = isWeeklyPaid ? input.loanDeduction : 0;
    const bonus = evaluateAttendanceBonus({
        rule: attendanceBonusRuleFor(input.policy, input.weekEnd),
        payType: input.payType,
        recipient: input.bonusRecipient,
        days: input.days,
    });
    const bpjs = resolvePeriodBpjs({
        policy: input.policy,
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
        loanDeduction,
        netPay: round2(
            input.workEarnings +
                bonus.amount +
                rounding.adjustment -
                bpjs.amount -
                loanDeduction,
        ),
    };
}
