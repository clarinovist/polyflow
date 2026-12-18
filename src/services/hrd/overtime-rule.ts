/**
 * Aturan hitung lembur HRD (toleransi + datang lebih awal), diterapkan saat
 * jam lembur DIBACA. Database tetap menyimpan jam lembur mentah (selisih jam
 * absensi dan jam shift); jam masuk/pulang yang tercatat tidak diubah.
 *
 * Plan: docs/plan/2026-12-18-toleransi-lembur.md (lokal).
 */

import type { PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { shiftStartAt } from './shift-window';
import type { WeeklyPayrollPolicy } from './weekly-payroll-policy';
import { readWeeklyPayrollPolicy } from './weekly-payroll-policy-reader';

export type OvertimeRule = Pick<
    WeeklyPayrollPolicy['overtime'],
    'toleranceMinutes' | 'earlyArrivalCountsAsOvertime'
>;

/** Perilaku sebelum aturan ini ada: semua kelebihan jam dihitung. */
export const DEFAULT_OVERTIME_RULE: OvertimeRule = Object.freeze({
    toleranceMinutes: 0,
    earlyArrivalCountsAsOvertime: true,
});

export interface OvertimeRuleInput {
    /** Jam lembur tersimpan (mentah). */
    overtimeHours: number;
    /** Upah lembur tersimpan (mentah). */
    overtimeEarnings: number;
    clockInAt: Date | null;
    /** Tanggal kerja WIB pada tengah malam UTC. */
    workDate: Date;
    /** Jam mulai shift `HH:MM` (WIB). */
    shiftStartTime: string;
    isOvertimeShift: boolean;
}

export interface AdjustedOvertime {
    overtimeHours: number;
    overtimeEarnings: number;
}

const MINUTES_PER_HOUR = 60;
const MS_PER_MINUTE = 60_000;
const CENTS = 100;

function round2(value: number): number {
    return Math.round(value * CENTS) / CENTS;
}

function isDefaultRule(rule: OvertimeRule): boolean {
    return (
        rule.toleranceMinutes === 0 &&
        rule.earlyArrivalCountsAsOvertime === true
    );
}

/** Menit antara jam masuk dan jam mulai shift bila datang lebih awal; selain itu 0. */
function earlyArrivalMinutes(
    input: OvertimeRuleInput,
    rule: OvertimeRule,
): number {
    if (
        rule.earlyArrivalCountsAsOvertime ||
        input.isOvertimeShift ||
        !input.clockInAt
    ) {
        return 0;
    }
    const shiftStart = shiftStartAt(
        input.workDate.toISOString().slice(0, 10),
        input.shiftStartTime,
    );
    if (!shiftStart) return 0;
    const earlyMs = shiftStart.getTime() - input.clockInAt.getTime();
    return Math.max(0, earlyMs / MS_PER_MINUTE);
}

/**
 * Jam dan upah lembur setelah aturan diterapkan. Hasil tidak pernah melebihi
 * nilai mentah. Jam tersimpan dibulatkan 0,01 jam, jadi batas toleransi
 * dibandingkan dalam menit bulat (10 menit tersimpan sebagai 0,17 jam).
 */
export function applyOvertimeRule(
    input: OvertimeRuleInput,
    rule: OvertimeRule,
): AdjustedOvertime {
    const { overtimeHours, overtimeEarnings } = input;
    const stored = { overtimeHours, overtimeEarnings };
    if (!(overtimeHours > 0) || isDefaultRule(rule)) return stored;

    const earlyMinutes = earlyArrivalMinutes(input, rule);
    const paidMinutes = Math.max(
        0,
        overtimeHours * MINUTES_PER_HOUR - earlyMinutes,
    );
    if (Math.round(paidMinutes) <= rule.toleranceMinutes) {
        return { overtimeHours: 0, overtimeEarnings: 0 };
    }
    if (earlyMinutes === 0) return stored;

    const hours = Math.min(
        round2(paidMinutes / MINUTES_PER_HOUR),
        overtimeHours,
    );
    return {
        overtimeHours: hours,
        overtimeEarnings: Math.min(
            round2((overtimeEarnings * hours) / overtimeHours),
            overtimeEarnings,
        ),
    };
}

function toOvertimeRule(
    overtime: WeeklyPayrollPolicy['overtime'],
): OvertimeRule {
    return {
        toleranceMinutes: overtime.toleranceMinutes,
        earlyArrivalCountsAsOvertime: overtime.earlyArrivalCountsAsOvertime,
    };
}

/**
 * Aturan lembur tenant dari aturan gaji mingguan. Data kosong atau rusak
 * memakai bawaan; kegagalan baca dicatat, bukan dilempar, supaya layar absensi
 * tetap tampil dengan jam mentah.
 */
export async function readOvertimeRule(
    db: PrismaClient,
): Promise<OvertimeRule> {
    try {
        const { policy } = await readWeeklyPayrollPolicy(db);
        return toOvertimeRule(policy.overtime);
    } catch (error) {
        logger.error('Gagal membaca aturan lembur; memakai bawaan', {
            module: 'OvertimeRule',
            error: error instanceof Error ? error.message : String(error),
        });
        return DEFAULT_OVERTIME_RULE;
    }
}
