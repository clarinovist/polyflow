import { describe, expect, it } from 'vitest';
import {
    resolveProductionAlertThresholds,
    type ProductionAlertThresholds,
} from '@/lib/production/alert-thresholds';
import { buildAffalSummary, type AffalExecutionInput } from '../affal-trends';

const DATES = ['2026-12-01', '2026-12-02'];
const DAY = '2026-12-01T03:00:00.000Z';
const DEFAULT_THRESHOLDS: ProductionAlertThresholds =
    resolveProductionAlertThresholds();

function run(
    rows: AffalExecutionInput[],
    thresholds = DEFAULT_THRESHOLDS,
) {
    return buildAffalSummary(rows, DATES, thresholds);
}

function row(
    startTime: string,
    quantityProduced: number,
    affal: number,
    category: string | null = 'MIXING',
): AffalExecutionInput {
    return { startTime: new Date(startTime), quantityProduced, affal, category };
}

describe('buildAffalSummary levels', () => {
    it('keeps a share exactly at a threshold on the lower level', () => {
        const summary = run([
            row(DAY, 90, 10, 'MIXING'),
            row(DAY, 89, 11, 'EXTRUSION'),
            row(DAY, 85, 15, 'PACKING'),
            row(DAY, 84, 16, 'OTHER'),
        ]);

        expect(
            summary.processes.map((series) => [
                series.process,
                series.rate,
                series.level,
            ]),
        ).toEqual([
            ['MIXING', 10, 'OK'],
            ['EXTRUSION', 11, 'WARNING'],
            ['PACKING', 15, 'WARNING'],
            ['OTHER', 16, 'ANOMALY'],
        ]);
    });

    it('classifies on the one-decimal rate shown to the user', () => {
        const [series] = run([row(DAY, 8996, 1004, 'MIXING')]).processes;

        expect(series).toMatchObject({ rate: 10, level: 'OK' });
    });

    it('reports 100 percent as an anomaly when there is affal but no output', () => {
        const [series] = run([row(DAY, 0, 5, 'PACKING')]).processes;

        expect(series).toMatchObject({ process: 'PACKING', rate: 100, level: 'ANOMALY' });
    });

    it('uses the tenant thresholds', () => {
        const thresholds = resolveProductionAlertThresholds({
            scrapWarningPercent: 5,
            scrapAnomalyPercent: 8,
        });
        const summary = run([row(DAY, 94, 6, 'MIXING')], thresholds);

        expect(summary).toMatchObject({
            warningPercent: 5,
            anomalyPercent: 8,
            processes: [{ rate: 6, level: 'WARNING' }],
        });
    });
});

describe('buildAffalSummary processes', () => {
    it('sums every execution of a process into one rate', () => {
        const [series] = run([
            row(DAY, 50, 5, 'MIXING'),
            row(DAY, 40, 5, 'MIXING'),
        ]).processes;

        expect(series).toMatchObject({
            process: 'MIXING',
            produced: 90,
            affal: 10,
            rate: 10,
            level: 'OK',
        });
    });

    it('leaves out processes with neither output nor affal', () => {
        const summary = run([
            row(DAY, 0, 0, 'MIXING'),
            row(DAY, 50, 0, 'EXTRUSION'),
        ]);

        expect(summary.processes.map((series) => series.process)).toEqual([
            'EXTRUSION',
        ]);
    });

    it('ignores executions outside the date range', () => {
        const summary = run([row('2026-11-30T03:00:00.000Z', 100, 100, 'MIXING')]);

        expect(summary.processes).toEqual([]);
    });

    it('gives a daily rate per day and null on days without data', () => {
        const [series] = run([row(DAY, 90, 10, 'MIXING')]).processes;

        expect(series.daily).toEqual([
            { date: '2026-12-01', rate: 10 },
            { date: '2026-12-02', rate: null },
        ]);
    });
});
