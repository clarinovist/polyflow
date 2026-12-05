import {
    classifyAffalLevel,
    type AffalLevel,
    type ProductionAlertThresholds,
} from '@/lib/production/alert-thresholds';
import {
    PROCESS_KEYS,
    processKeyFromCategory,
    type ProcessKey,
} from '@/lib/production/process-keys';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { percentOf, sumBy } from './numbers';
import type { AffalSeries, AffalSummary } from './types';

export interface AffalExecutionInput {
    startTime: Date;
    quantityProduced: number;
    /** Total affal of the execution (executionScrapTotal). */
    affal: number;
    category: string | null;
}

interface DatedAffalRow {
    date: string;
    process: ProcessKey;
    produced: number;
    affal: number;
}

const LEVEL_BY_CLASSIFICATION: Record<AffalLevel, AffalSeries['level']> = {
    NONE: 'NONE',
    OK: 'OK',
    WARNING: 'WARNING',
    CRITICAL: 'ANOMALY',
};

function toDatedRow(execution: AffalExecutionInput): DatedAffalRow {
    return {
        date: toBusinessDateString(execution.startTime),
        process: processKeyFromCategory(execution.category),
        produced: execution.quantityProduced,
        affal: execution.affal,
    };
}

/** Affal share = affal / (produced + affal), same formula as the desktop analytics. */
function rateOf(rows: readonly DatedAffalRow[]): number | null {
    const produced = sumBy(rows, (row) => row.produced);
    const affal = sumBy(rows, (row) => row.affal);
    return percentOf(affal, produced + affal);
}

function buildProcessSeries(
    process: ProcessKey,
    rows: readonly DatedAffalRow[],
    dates: readonly string[],
    thresholds: ProductionAlertThresholds,
): AffalSeries {
    const rate = rateOf(rows);
    return {
        process,
        produced: sumBy(rows, (row) => row.produced),
        affal: sumBy(rows, (row) => row.affal),
        rate,
        level: LEVEL_BY_CLASSIFICATION[classifyAffalLevel(thresholds, rate)],
        daily: dates.map((date) => ({
            date,
            rate: rateOf(rows.filter((row) => row.date === date)),
        })),
    };
}

/** Affal per process (not per unit). Processes with no output and no affal are left out. */
export function buildAffalSummary(
    executions: readonly AffalExecutionInput[],
    dates: readonly string[],
    thresholds: ProductionAlertThresholds,
): AffalSummary {
    const dateSet = new Set(dates);
    const rows = executions
        .map(toDatedRow)
        .filter((row) => dateSet.has(row.date));
    const processes = PROCESS_KEYS.map((process) =>
        buildProcessSeries(
            process,
            rows.filter((row) => row.process === process),
            dates,
            thresholds,
        ),
    ).filter((series) => series.rate !== null);
    return {
        warningPercent: thresholds.scrapWarningPercent,
        anomalyPercent: thresholds.scrapAnomalyPercent,
        processes,
    };
}
