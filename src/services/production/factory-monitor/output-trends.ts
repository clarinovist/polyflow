import {
    processKeyFromCategory,
    type ProcessKey,
} from '@/lib/production/process-keys';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { roundTo, sumBy } from './numbers';
import { processRank, processUnitKey } from './process-unit';
import type {
    DailyOutputPoint,
    OutputPerPresentSeries,
    OutputSeries,
} from './types';

const PER_PERSON_DECIMALS = 2;

export interface OutputExecutionInput {
    startTime: Date;
    quantityProduced: number;
    category: string | null;
    unit: string;
}

interface OutputGroup {
    process: ProcessKey;
    unit: string;
    quantityByDate: Map<string, number>;
}

function groupByProcessUnit(
    executions: readonly OutputExecutionInput[],
    dateSet: ReadonlySet<string>,
): OutputGroup[] {
    const groups = new Map<string, OutputGroup>();
    for (const execution of executions) {
        const date = toBusinessDateString(execution.startTime);
        if (!dateSet.has(date)) continue;
        const process = processKeyFromCategory(execution.category);
        const key = processUnitKey(process, execution.unit);
        const group = groups.get(key) ?? {
            process,
            unit: execution.unit,
            quantityByDate: new Map<string, number>(),
        };
        group.quantityByDate.set(
            date,
            (group.quantityByDate.get(date) ?? 0) + execution.quantityProduced,
        );
        groups.set(key, group);
    }
    return [...groups.values()];
}

function toOutputSeries(
    group: OutputGroup,
    dates: readonly string[],
): OutputSeries {
    const points: DailyOutputPoint[] = dates.map((date) => ({
        date,
        quantity: group.quantityByDate.get(date) ?? 0,
    }));
    return {
        process: group.process,
        unit: group.unit,
        total: sumBy(points, (point) => point.quantity),
        points,
    };
}

/** Output per process + unit per WIB day. Units are never summed together. */
export function buildOutputSeries(
    executions: readonly OutputExecutionInput[],
    dates: readonly string[],
): OutputSeries[] {
    return groupByProcessUnit(executions, new Set(dates))
        .map((group) => toOutputSeries(group, dates))
        .sort(
            (a, b) =>
                processRank(a.process) - processRank(b.process) ||
                b.total - a.total ||
                a.unit.localeCompare(b.unit, 'id'),
        );
}

function perPersonPoint(
    point: DailyOutputPoint,
    present: number,
): OutputPerPresentSeries['points'][number] {
    return {
        date: point.date,
        present,
        perPerson:
            present > 0
                ? roundTo(point.quantity / present, PER_PERSON_DECIMALS)
                : null,
    };
}

/** Output per person present; average = range output / sum of daily present. */
export function buildOutputPerPresent(
    series: readonly OutputSeries[],
    presentByDate: Readonly<Record<string, number>>,
    dates: readonly string[],
): OutputPerPresentSeries[] {
    const presentTotal = sumBy(dates, (date) => presentByDate[date] ?? 0);
    return series.map((item) => ({
        process: item.process,
        unit: item.unit,
        points: item.points.map((point) =>
            perPersonPoint(point, presentByDate[point.date] ?? 0),
        ),
        average:
            presentTotal > 0
                ? roundTo(item.total / presentTotal, PER_PERSON_DECIMALS)
                : null,
    }));
}
