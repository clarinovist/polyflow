/**
 * Periode gaji mingguan, termasuk cut off khusus untuk satu minggu.
 *
 * Murni, tanpa DB. Periode biasa selalu 7 hari. HRD bisa memajukan cut off satu
 * minggu (mis. karena gajian dimajukan): periode itu berakhir lebih awal, dan sisa
 * harinya ikut periode berikutnya. Setiap tanggal tetap masuk tepat satu periode.
 *
 * Plan: docs/plan/2026-12-30-cutoff-gaji-khusus.md (lokal).
 */

import { z } from 'zod';
import { endOfWeek, startOfWeek } from './week-range';

const DAYS_PER_WEEK = 7;
/** Sisa 6 hari dari minggu sebelumnya ditambah satu minggu penuh. */
export const MAX_PERIOD_DAYS = 13;
export const MAX_CUTOFFS = 100;

export const CUTOFF_BPJS_MODES = ['THIS_PERIOD', 'NEXT_PERIOD'] as const;

const minDaysSchema = z.number().int().min(1).max(MAX_PERIOD_DAYS).nullable();

export const payCutoffSchema = z.object({
    /** Hari terakhir periode yang dipendekkan (YYYY-MM-DD). */
    cutoffDate: z.iso.date(),
    /** Minimal hari hadir untuk premi di periode ini; null = ikut aturan biasa. */
    minDaysPresent: minDaysSchema,
    /** Minimal hari hadir di periode berikutnya yang lebih panjang; null = ikut aturan biasa. */
    nextMinDaysPresent: minDaysSchema,
    /** Periode yang menanggung potongan BPJS minggu ini. */
    bpjs: z.enum(CUTOFF_BPJS_MODES),
});

export const payCutoffsSchema = z
    .array(payCutoffSchema)
    .max(MAX_CUTOFFS)
    .refine(
        (cutoffs) =>
            new Set(cutoffs.map((c) => c.cutoffDate)).size === cutoffs.length,
        'Tanggal cut off khusus tidak boleh ganda',
    );

export type PayCutoff = z.infer<typeof payCutoffSchema>;
export type CutoffBpjsMode = (typeof CUTOFF_BPJS_MODES)[number];

export interface PayPeriod {
    weekStart: Date;
    weekEnd: Date;
}

export interface PayPeriodRules {
    /** Hari pertama minggu gajian biasa (0 = Minggu … 6 = Sabtu). */
    weekStartDay: number;
    cutoffs: readonly PayCutoff[];
}

export function dateKeyOf(date: Date): string {
    return date.toISOString().slice(0, 10);
}

export function addUtcDays(date: Date, days: number): Date {
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + days);
    return next;
}

function startOfDateKey(dateKey: string): Date {
    return new Date(`${dateKey}T00:00:00.000Z`);
}

function endOfDateKey(dateKey: string): Date {
    return new Date(`${dateKey}T23:59:59.999Z`);
}

/** Minggu gajian biasa (7 hari) yang memuat `date`, tanpa melihat cut off khusus. */
export function regularPayWeekFor(date: Date, weekStartDay: number): PayPeriod {
    return {
        weekStart: startOfWeek(date, weekStartDay),
        weekEnd: endOfWeek(date, weekStartDay),
    };
}

/**
 * Cut off khusus di satu minggu biasa. Hari terakhir minggu itu bukan cut off
 * khusus. Bila ada lebih dari satu (hari awal minggu pernah diganti), dipakai yang
 * paling awal.
 */
function cutoffInRegularWeek(
    { weekStart, weekEnd }: PayPeriod,
    cutoffs: readonly PayCutoff[],
): PayCutoff | null {
    const first = dateKeyOf(weekStart);
    const last = dateKeyOf(weekEnd);
    const [earliest] = cutoffs
        .filter((c) => c.cutoffDate >= first && c.cutoffDate < last)
        .sort((a, b) => (a.cutoffDate < b.cutoffDate ? -1 : 1));
    return earliest ?? null;
}

export interface PeriodCutoffs {
    regularWeek: PayPeriod;
    previousRegularWeek: PayPeriod;
    /** Cut off khusus yang mengakhiri periode ini. */
    own: PayCutoff | null;
    /** Cut off khusus periode sebelumnya, yang sisa harinya ikut periode ini. */
    previous: PayCutoff | null;
}

/** Akhir periode selalu jatuh di minggu biasa miliknya, jadi cukup `weekEnd`. */
export function cutoffsOfPeriod(
    weekEnd: Date,
    { weekStartDay, cutoffs }: PayPeriodRules,
): PeriodCutoffs {
    const regularWeek = regularPayWeekFor(weekEnd, weekStartDay);
    const previousRegularWeek = regularPayWeekFor(
        addUtcDays(regularWeek.weekStart, -1),
        weekStartDay,
    );
    return {
        regularWeek,
        previousRegularWeek,
        own: cutoffInRegularWeek(regularWeek, cutoffs),
        previous: cutoffInRegularWeek(previousRegularWeek, cutoffs),
    };
}

/** Periode milik satu minggu biasa setelah cut off khusus diterapkan. */
function periodOfRegularWeek(
    week: PayPeriod,
    rules: PayPeriodRules,
): PayPeriod {
    const { own, previous } = cutoffsOfPeriod(week.weekEnd, rules);
    return {
        weekStart: previous
            ? addUtcDays(startOfDateKey(previous.cutoffDate), 1)
            : week.weekStart,
        weekEnd: own ? endOfDateKey(own.cutoffDate) : week.weekEnd,
    };
}

/** Periode gaji yang memuat `date` (tanggal kalender pada UTC). */
export function payWeekFor(date: Date, rules: PayPeriodRules): PayPeriod {
    const week = regularPayWeekFor(date, rules.weekStartDay);
    const cutoff = cutoffInRegularWeek(week, rules.cutoffs);
    const isAfterCutoff =
        cutoff !== null && dateKeyOf(date) > cutoff.cutoffDate;
    return periodOfRegularWeek(
        isAfterCutoff
            ? regularPayWeekFor(
                  addUtcDays(week.weekStart, DAYS_PER_WEEK),
                  rules.weekStartDay,
              )
            : week,
        rules,
    );
}

/** Periode yang menanggung potongan BPJS minggu biasa yang memuat `date`. */
export function bpjsPeriodFor(date: Date, rules: PayPeriodRules): PayPeriod {
    const week = regularPayWeekFor(date, rules.weekStartDay);
    const cutoff = cutoffInRegularWeek(week, rules.cutoffs);
    return cutoff?.bpjs === 'NEXT_PERIOD'
        ? payWeekFor(addUtcDays(week.weekStart, DAYS_PER_WEEK), rules)
        : periodOfRegularWeek(week, rules);
}

/** Alasan cut off tidak bisa dipakai menurut hari awal minggu; null bila bisa. */
export function cutoffProblem(
    cutoffDate: string,
    { weekStartDay, cutoffs }: PayPeriodRules,
): string | null {
    const week = regularPayWeekFor(startOfDateKey(cutoffDate), weekStartDay);
    if (dateKeyOf(week.weekEnd) === cutoffDate) {
        return 'Tanggal ini memang cut off biasa. Pilih tanggal yang lebih awal di minggu itu.';
    }
    const others = cutoffs.filter((c) => c.cutoffDate !== cutoffDate);
    return cutoffInRegularWeek(week, others)
        ? 'Minggu gajian ini sudah punya cut off khusus. Hapus yang lama dulu.'
        : null;
}
