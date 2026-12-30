import { describe, expect, it } from 'vitest';
import {
    addUtcDays,
    bpjsPeriodFor,
    cutoffProblem,
    dateKeyOf,
    payWeekFor,
    type PayCutoff,
    type PayPeriodRules,
} from '../pay-period';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const cutoff = (
    cutoffDate: string,
    overrides: Partial<PayCutoff> = {},
): PayCutoff => ({
    cutoffDate,
    minDaysPresent: null,
    nextMinDaysPresent: null,
    bpjs: 'THIS_PERIOD',
    ...overrides,
});
const FRIDAY = 5;
const rules = (...cutoffs: PayCutoff[]): PayPeriodRules => ({
    weekStartDay: FRIDAY,
    cutoffs,
});
const period = (iso: string, r: PayPeriodRules) => {
    const { weekStart, weekEnd } = payWeekFor(utc(iso), r);
    return [dateKeyOf(weekStart), dateKeyOf(weekEnd)];
};

describe('payWeekFor', () => {
    const r = rules(cutoff('2026-12-29'));

    it('ends the week early and moves the remaining days to the next period', () => {
        expect(period('2026-12-25', r)).toEqual(['2026-12-25', '2026-12-29']);
        expect(period('2026-12-29', r)).toEqual(['2026-12-25', '2026-12-29']);
        expect(period('2026-12-30', r)).toEqual(['2026-12-30', '2027-01-07']);
        expect(period('2027-01-07', r)).toEqual(['2026-12-30', '2027-01-07']);
    });

    it('leaves the weeks before and after untouched', () => {
        expect(period('2026-12-24', r)).toEqual(['2026-12-18', '2026-12-24']);
        expect(period('2027-01-08', r)).toEqual(['2027-01-08', '2027-01-14']);
    });

    it('keeps the end-of-day convention for the period end', () => {
        expect(payWeekFor(utc('2026-12-26'), r).weekEnd.toISOString()).toBe(
            '2026-12-29T23:59:59.999Z',
        );
    });

    it('supports cut-offs in two consecutive weeks', () => {
        const two = rules(cutoff('2026-12-29'), cutoff('2027-01-05'));
        expect(period('2026-12-31', two)).toEqual(['2026-12-30', '2027-01-05']);
        expect(period('2027-01-06', two)).toEqual(['2027-01-06', '2027-01-14']);
    });

    it('ignores a cut-off on the regular last day', () => {
        const same = rules(cutoff('2026-12-31'));
        expect(period('2026-12-31', same)).toEqual(['2026-12-25', '2026-12-31']);
    });

    it.each([
        ['none', []],
        ['one', ['2026-12-29']],
        ['first day of the week', ['2026-12-25']],
        ['consecutive', ['2026-12-29', '2027-01-01', '2027-01-13']],
        ['two in one week', ['2026-12-27', '2026-12-29']],
    ])('puts every date in exactly one period (%s)', (_name, dates) => {
        const r2 = rules(...dates.map((d) => cutoff(d)));
        const days = Array.from({ length: 70 }, (_, i) =>
            addUtcDays(utc('2026-12-04'), i),
        );
        for (const day of days) {
            const own = payWeekFor(day, r2);
            expect(own.weekStart <= day && day <= own.weekEnd).toBe(true);
            // Hari pertama periode berikutnya tepat sehari setelah periode ini.
            const next = payWeekFor(addUtcDays(own.weekEnd, 1), r2);
            expect(dateKeyOf(next.weekStart)).toBe(
                dateKeyOf(addUtcDays(own.weekEnd, 1)),
            );
            expect(payWeekFor(own.weekStart, r2)).toEqual(own);
        }
    });
});

describe('bpjsPeriodFor', () => {
    it('stays in the shortened period unless moved to the next one', () => {
        const monthEnd = utc('2026-12-31');
        const stay = bpjsPeriodFor(monthEnd, rules(cutoff('2026-12-29')));
        const move = bpjsPeriodFor(
            monthEnd,
            rules(cutoff('2026-12-29', { bpjs: 'NEXT_PERIOD' })),
        );
        expect(dateKeyOf(stay.weekStart)).toBe('2026-12-25');
        expect(dateKeyOf(move.weekStart)).toBe('2026-12-30');
    });
});

describe('cutoffProblem', () => {
    it('accepts an earlier day and rejects the regular cut-off day', () => {
        expect(cutoffProblem('2026-12-29', rules())).toBeNull();
        expect(cutoffProblem('2026-12-31', rules())).toContain('cut off biasa');
    });

    it('rejects a second cut-off in the same week but not itself', () => {
        const r = rules(cutoff('2026-12-29'));
        expect(cutoffProblem('2026-12-28', r)).toContain('sudah punya');
        expect(cutoffProblem('2026-12-29', r)).toBeNull();
    });
});
