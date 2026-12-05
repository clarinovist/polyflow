import { describe, expect, it } from 'vitest';
import {
    buildOutputPerPresent,
    buildOutputSeries,
    type OutputExecutionInput,
} from '../output-trends';

const DATES = ['2026-12-01', '2026-12-02', '2026-12-03'];

function execution(
    startTime: string,
    quantityProduced: number,
    category: string | null,
    unit: string,
): OutputExecutionInput {
    return { startTime: new Date(startTime), quantityProduced, category, unit };
}

const EXECUTIONS: OutputExecutionInput[] = [
    execution('2026-12-01T03:00:00.000Z', 60, 'MIXING', 'KG'),
    // 17:30 UTC on 1 Dec is 00:30 WIB on 2 Dec.
    execution('2026-12-01T17:30:00.000Z', 40, 'MIXING', 'KG'),
    execution('2026-12-02T03:00:00.000Z', 30, 'MIXING', 'BAL'),
    execution('2026-12-03T03:00:00.000Z', 80, 'EXTRUSION', 'KG'),
    execution('2026-12-03T03:00:00.000Z', 7, 'PACKING', 'KARTON'),
    execution('2026-12-03T03:00:00.000Z', 5, null, 'KG'),
    execution('2026-11-30T03:00:00.000Z', 999, 'MIXING', 'KG'),
];

describe('buildOutputSeries', () => {
    it('groups by WIB business date so 00:30 WIB belongs to the next day', () => {
        const [series] = buildOutputSeries(
            [execution('2026-12-01T17:30:00.000Z', 40, 'MIXING', 'KG')],
            DATES,
        );

        expect(series.points).toEqual([
            { date: '2026-12-01', quantity: 0 },
            { date: '2026-12-02', quantity: 40 },
            { date: '2026-12-03', quantity: 0 },
        ]);
    });

    it('keeps units apart and orders processes MIXING, EXTRUSION, PACKING, OTHER', () => {
        const keys = buildOutputSeries(EXECUTIONS, DATES).map(
            (series) => series.process + '|' + series.unit,
        );

        expect(keys).toEqual([
            'MIXING|KG',
            'MIXING|BAL',
            'EXTRUSION|KG',
            'PACKING|KARTON',
            'OTHER|KG',
        ]);
    });

    it('sums each series and fills days without output with zero', () => {
        const mixingKg = buildOutputSeries(EXECUTIONS, DATES)[0];

        expect(mixingKg.total).toBe(100);
        expect(mixingKg.points.map((point) => point.quantity)).toEqual([
            60, 40, 0,
        ]);
    });

    it('orders series of the same process by total, highest first', () => {
        const series = buildOutputSeries(
            [
                execution('2026-12-01T03:00:00.000Z', 100, 'MIXING', 'KG'),
                execution('2026-12-01T03:00:00.000Z', 150, 'MIXING', 'BAL'),
            ],
            DATES,
        );

        expect(series.map((item) => item.unit)).toEqual(['BAL', 'KG']);
    });

    it('maps unknown and missing categories to OTHER', () => {
        const series = buildOutputSeries(
            [
                execution('2026-12-01T03:00:00.000Z', 1, 'FINISHING', 'KG'),
                execution('2026-12-01T03:00:00.000Z', 2, null, 'KG'),
            ],
            DATES,
        );

        expect(series).toHaveLength(1);
        expect(series[0]).toMatchObject({ process: 'OTHER', total: 3 });
    });

    it('ignores executions outside the date range', () => {
        const series = buildOutputSeries(
            [execution('2026-11-30T03:00:00.000Z', 999, 'MIXING', 'KG')],
            DATES,
        );

        expect(series).toEqual([]);
    });
});

describe('buildOutputPerPresent', () => {
    const present = { '2026-12-01': 10, '2026-12-02': 0, '2026-12-03': 5 };

    it('divides daily output by present people and averages over the range', () => {
        const series = buildOutputPerPresent(
            buildOutputSeries(EXECUTIONS, DATES),
            present,
            DATES,
        );

        expect(series[0]).toMatchObject({ process: 'MIXING', unit: 'KG' });
        expect(series[0].points).toEqual([
            { date: '2026-12-01', present: 10, perPerson: 6 },
            { date: '2026-12-02', present: 0, perPerson: null },
            { date: '2026-12-03', present: 5, perPerson: 0 },
        ]);
        expect(series[0].average).toBe(6.67);
        expect(series[1].average).toBe(2);
    });

    it('rounds per person values to two decimals', () => {
        const series = buildOutputPerPresent(
            [
                {
                    process: 'MIXING',
                    unit: 'KG',
                    total: 10,
                    points: [{ date: '2026-12-01', quantity: 10 }],
                },
            ],
            { '2026-12-01': 3 },
            ['2026-12-01'],
        );

        expect(series[0].points[0].perPerson).toBe(3.33);
        expect(series[0].average).toBe(3.33);
    });

    it('returns null averages when nobody was present', () => {
        const series = buildOutputPerPresent(
            buildOutputSeries(EXECUTIONS, DATES),
            {},
            DATES,
        );

        expect(series[0].average).toBeNull();
        expect(series[0].points[0].perPerson).toBeNull();
    });
});
