/** Isian formulir cut off khusus sebelum masuk ke draf aturan. */

import {
    MAX_PERIOD_DAYS,
    addUtcDays,
    cutoffProblem,
    payWeekFor,
    type CutoffBpjsMode,
    type PayCutoff,
    type PayPeriod,
} from '@/services/hrd/pay-period';
import type { WeeklyPayrollPolicy } from '@/services/hrd/weekly-payroll-policy';
import { describePayWeekPeriod } from '@/services/hrd/weekly-loan-deduction';
import { parseIntegerInRange } from './rules-draft';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface CutoffDraft {
    cutoffDate: string;
    /** Teks; kosong = ikut aturan biasa. */
    minDaysPresent: string;
    nextMinDaysPresent: string;
    bpjs: CutoffBpjsMode;
}

export const EMPTY_CUTOFF_DRAFT: CutoffDraft = Object.freeze({
    cutoffDate: '',
    minDaysPresent: '',
    nextMinDaysPresent: '',
    bpjs: 'THIS_PERIOD',
});

export type CutoffDraftResult =
    | { ok: true; cutoff: PayCutoff }
    | { ok: false; error: string };

export interface CutoffPeriods {
    current: string;
    currentDays: number;
    next: string;
    nextDays: number;
}

function dayCount({ weekStart, weekEnd }: PayPeriod): number {
    return Math.ceil((weekEnd.getTime() - weekStart.getTime()) / MS_PER_DAY);
}

/** Dua periode yang terpengaruh satu cut off, bersama cut off lain yang sudah ada. */
export function describeCutoffPeriods(
    cutoff: PayCutoff,
    { weekStartDay, cutoffs }: WeeklyPayrollPolicy,
): CutoffPeriods {
    const others = cutoffs.filter((c) => c.cutoffDate !== cutoff.cutoffDate);
    const rules = { weekStartDay, cutoffs: [...others, cutoff] };
    const current = payWeekFor(
        new Date(`${cutoff.cutoffDate}T00:00:00.000Z`),
        rules,
    );
    const next = payWeekFor(addUtcDays(current.weekEnd, 1), rules);
    return {
        current: describePayWeekPeriod(current),
        currentDays: dayCount(current),
        next: describePayWeekPeriod(next),
        nextDays: dayCount(next),
    };
}

function parseOptionalDays(text: string): number | null | undefined {
    if (text.trim() === '') return null;
    return parseIntegerInRange(text, 1, MAX_PERIOD_DAYS) ?? undefined;
}

export function cutoffFromDraft(
    draft: CutoffDraft,
    policy: WeeklyPayrollPolicy,
): CutoffDraftResult {
    const { cutoffDate, bpjs } = draft;
    if (!ISO_DATE.test(cutoffDate)) {
        return { ok: false, error: 'Isi tanggal cut off' };
    }
    if (policy.cutoffs.some((c) => c.cutoffDate === cutoffDate)) {
        return { ok: false, error: 'Tanggal cut off ini sudah ada di daftar' };
    }
    const problem = cutoffProblem(cutoffDate, policy);
    if (problem) return { ok: false, error: problem };

    const minDaysPresent = parseOptionalDays(draft.minDaysPresent);
    const nextMinDaysPresent = parseOptionalDays(draft.nextMinDaysPresent);
    if (minDaysPresent === undefined || nextMinDaysPresent === undefined) {
        return {
            ok: false,
            error: `Isi minimal hari hadir dengan angka 1–${MAX_PERIOD_DAYS}, atau kosongkan`,
        };
    }
    return {
        ok: true,
        cutoff: { cutoffDate, minDaysPresent, nextMinDaysPresent, bpjs },
    };
}
