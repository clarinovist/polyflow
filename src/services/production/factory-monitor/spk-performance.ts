import {
    processKeyFromCategory,
    type ProcessKey,
} from '@/lib/production/process-keys';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { wibWeekStart } from './date-range';
import { percentOf, sumBy } from './numbers';
import { compareProcessThenUnit, processUnitKey } from './process-unit';
import type { OnTimeSummary, RealizationSeries } from './types';

export interface SpkOrderInput {
    category: string | null;
    unit: string;
    plannedQuantity: number;
    /** null when no actual quantity was recorded; counted as 0. */
    actualQuantity: number | null;
    plannedEndDate: Date | null;
    actualEndDate: Date;
}

type PlannedOrder = SpkOrderInput & { plannedEndDate: Date };

type RealizationBucket = 'atOrAbove100' | 'between90And100' | 'below90';

interface OrderGroup {
    process: ProcessKey;
    unit: string;
    orders: SpkOrderInput[];
}

/** Integer comparison (no division) so exactly 90% lands in the 90-100 bucket. */
function realizationBucket(order: SpkOrderInput): RealizationBucket {
    const actual = order.actualQuantity ?? 0;
    if (actual >= order.plannedQuantity) return 'atOrAbove100';
    if (actual * 10 >= order.plannedQuantity * 9) return 'between90And100';
    return 'below90';
}

function groupByProcessUnit(orders: readonly SpkOrderInput[]): OrderGroup[] {
    const groups = new Map<string, OrderGroup>();
    for (const order of orders) {
        const process = processKeyFromCategory(order.category);
        const key = processUnitKey(process, order.unit);
        const group = groups.get(key) ?? {
            process,
            unit: order.unit,
            orders: [],
        };
        group.orders.push(order);
        groups.set(key, group);
    }
    return [...groups.values()];
}

function toRealizationSeries(group: OrderGroup): RealizationSeries {
    const planned = sumBy(group.orders, (order) => order.plannedQuantity);
    const actual = sumBy(group.orders, (order) => order.actualQuantity ?? 0);
    const counts: Record<RealizationBucket, number> = {
        atOrAbove100: 0,
        between90And100: 0,
        below90: 0,
    };
    for (const order of group.orders) {
        if (order.plannedQuantity > 0) {
            counts[realizationBucket(order)] += 1;
        }
    }
    return {
        process: group.process,
        unit: group.unit,
        orders: group.orders.length,
        planned,
        actual,
        rate: percentOf(actual, planned),
        atOrAbove100: counts.atOrAbove100,
        between90And100: counts.between90And100,
        below90: counts.below90,
    };
}

/** Realisation per process + unit: actual / planned of SPK completed in range. */
export function buildRealization(
    orders: readonly SpkOrderInput[],
): RealizationSeries[] {
    return groupByProcessUnit(orders)
        .map(toRealizationSeries)
        .sort(compareProcessThenUnit);
}

function isPlanned(order: SpkOrderInput): order is PlannedOrder {
    return order.plannedEndDate !== null;
}

/** Compared by WIB calendar date: finishing later the same day is on time. */
function isLate(order: PlannedOrder): boolean {
    return (
        toBusinessDateString(order.actualEndDate) >
        toBusinessDateString(order.plannedEndDate)
    );
}

function weeklyCounts(
    measured: readonly PlannedOrder[],
    dates: readonly string[],
): OnTimeSummary['weekly'] {
    const weekStarts = [...new Set(dates.map((date) => wibWeekStart(date)))];
    const counts = new Map<string, { onTime: number; late: number }>(
        weekStarts.map((weekStart) => [weekStart, { onTime: 0, late: 0 }]),
    );
    for (const order of measured) {
        const count = counts.get(
            wibWeekStart(toBusinessDateString(order.actualEndDate)),
        );
        if (!count) continue;
        if (isLate(order)) count.late += 1;
        else count.onTime += 1;
    }
    return weekStarts.map((weekStart) => {
        const count = counts.get(weekStart);
        return {
            weekStart,
            onTime: count?.onTime ?? 0,
            late: count?.late ?? 0,
        };
    });
}

/** On-time SPK; weeks come from the range so empty weeks still appear. */
export function buildOnTime(
    orders: readonly SpkOrderInput[],
    dates: readonly string[],
): OnTimeSummary {
    const measured = orders.filter(isPlanned);
    const late = measured.filter(isLate).length;
    const onTime = measured.length - late;
    return {
        completed: orders.length,
        measured: measured.length,
        onTime,
        late,
        withoutPlan: orders.length - measured.length,
        rate: percentOf(onTime, measured.length),
        weekly: weeklyCounts(measured, dates),
    };
}
