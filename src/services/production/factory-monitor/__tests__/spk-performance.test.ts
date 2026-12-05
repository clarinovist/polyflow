import { describe, expect, it } from 'vitest';
import { listDates } from '../date-range';
import {
    buildOnTime,
    buildRealization,
    type SpkOrderInput,
} from '../spk-performance';

const DATES = listDates('2026-11-30', '2026-12-13');

function order(overrides: Partial<SpkOrderInput> = {}): SpkOrderInput {
    return {
        category: 'MIXING',
        unit: 'KG',
        plannedQuantity: 100,
        actualQuantity: 100,
        plannedEndDate: new Date('2026-12-03T03:00:00.000Z'),
        actualEndDate: new Date('2026-12-03T03:00:00.000Z'),
        ...overrides,
    };
}

describe('buildRealization', () => {
    it('groups by process and unit and buckets each SPK by realisation', () => {
        const series = buildRealization([
            order({ actualQuantity: 95 }),
            order({ actualQuantity: 100 }),
            order({ unit: 'BAL', plannedQuantity: 0, actualQuantity: 5 }),
            order({ category: 'EXTRUSION', actualQuantity: null }),
            order({ category: 'EXTRUSION', actualQuantity: 90 }),
            order({ category: 'EXTRUSION', actualQuantity: 89.9 }),
        ]);

        expect(series.map((item) => [item.process, item.unit])).toEqual([
            ['MIXING', 'BAL'],
            ['MIXING', 'KG'],
            ['EXTRUSION', 'KG'],
        ]);
        expect(series[0]).toMatchObject({
            orders: 1,
            planned: 0,
            actual: 5,
            rate: null,
            atOrAbove100: 0,
            between90And100: 0,
            below90: 0,
        });
        expect(series[1]).toMatchObject({
            orders: 2,
            planned: 200,
            actual: 195,
            rate: 97.5,
            atOrAbove100: 1,
            between90And100: 1,
            below90: 0,
        });
        expect(series[2]).toMatchObject({
            orders: 3,
            planned: 300,
            rate: 60,
            atOrAbove100: 0,
            between90And100: 1,
            below90: 2,
        });
    });

    it('returns an empty list when no SPK completed', () => {
        expect(buildRealization([])).toEqual([]);
    });
});

describe('buildOnTime', () => {
    const sameDayFinish = order({
        plannedEndDate: new Date('2026-12-03T03:00:00.000Z'),
        actualEndDate: new Date('2026-12-03T10:00:00.000Z'),
    });
    const lateByCalendarDay = order({
        // 00:30 WIB on 3 Dec planned; finished on 4 Dec.
        plannedEndDate: new Date('2026-12-02T16:30:00.000Z'),
        actualEndDate: new Date('2026-12-04T03:00:00.000Z'),
    });
    // 00:00 WIB on 8 Dec finish against a planned 8 Dec: on time.
    const midnightBoundary = order({
        plannedEndDate: new Date('2026-12-08T03:00:00.000Z'),
        actualEndDate: new Date('2026-12-07T17:00:00.000Z'),
    });
    const withoutPlan = order({
        plannedEndDate: null,
        actualEndDate: new Date('2026-12-05T03:00:00.000Z'),
    });
    const lateNextWeek = order({
        plannedEndDate: new Date('2026-12-07T03:00:00.000Z'),
        actualEndDate: new Date('2026-12-10T03:00:00.000Z'),
    });

    it('counts on-time and late SPK by WIB calendar date', () => {
        const summary = buildOnTime(
            [sameDayFinish, lateByCalendarDay, midnightBoundary, withoutPlan, lateNextWeek],
            DATES,
        );

        expect(summary).toMatchObject({
            completed: 5,
            measured: 4,
            onTime: 2,
            late: 2,
            withoutPlan: 1,
            rate: 50,
        });
        expect(summary.weekly).toEqual([
            { weekStart: '2026-11-30', onTime: 1, late: 1 },
            { weekStart: '2026-12-07', onTime: 1, late: 1 },
        ]);
    });

    it('counts a finish later the same day as on time', () => {
        expect(buildOnTime([sameDayFinish], DATES)).toMatchObject({
            onTime: 1,
            late: 0,
            rate: 100,
        });
    });

    it('keeps empty weeks of the range in the weekly series as zero', () => {
        expect(buildOnTime([sameDayFinish], DATES).weekly).toEqual([
            { weekStart: '2026-11-30', onTime: 1, late: 0 },
            { weekStart: '2026-12-07', onTime: 0, late: 0 },
        ]);
    });

    it('leaves SPK without a plan out of the rate', () => {
        expect(buildOnTime([withoutPlan], DATES)).toMatchObject({
            completed: 1,
            measured: 0,
            withoutPlan: 1,
            rate: null,
        });
    });

    it('counts SPK finished outside the listed weeks in the totals only', () => {
        const outside = order({
            plannedEndDate: new Date('2026-12-20T03:00:00.000Z'),
            actualEndDate: new Date('2026-12-20T03:00:00.000Z'),
        });
        const summary = buildOnTime([outside], DATES);

        expect(summary).toMatchObject({ measured: 1, onTime: 1 });
        expect(summary.weekly.every((week) => week.onTime === 0)).toBe(true);
    });

    it('returns a null rate for an empty list', () => {
        expect(buildOnTime([], DATES)).toMatchObject({
            completed: 0,
            rate: null,
            weekly: [
                { weekStart: '2026-11-30', onTime: 0, late: 0 },
                { weekStart: '2026-12-07', onTime: 0, late: 0 },
            ],
        });
    });
});
