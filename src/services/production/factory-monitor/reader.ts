import type { PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { overviewDateRange } from '@/services/hrd/employee-attendance-rate';
import { wibDateStringFrom } from '@/services/hrd/shift-window';
import { buildAffalSummary } from './affal-trends';
import { listDates, resolveRangeBounds, type RangeBounds } from './date-range';
import { buildDowntimeSummary } from './downtime-trends';
import { countPresentByDate } from './present-count';
import { buildOutputPerPresent, buildOutputSeries } from './output-trends';
import { assertFactoryMonitorDays } from './range-days';
import {
    buildQueueSections,
    mapDowntimeRows,
    mapExecutionRows,
    mapOrderRows,
} from './reader-mapping';
import {
    loadAlertThresholds,
    loadCompletedOrderRows,
    loadDowntimeRows,
    loadExecutionRows,
    loadPresentRows,
    loadQueueRows,
} from './reader-queries';
import { buildOnTime, buildRealization } from './spk-performance';
import type {
    AffalSummary,
    DowntimeSummary,
    FactoryMonitorTrends,
    MonitorSection,
    OnTimeSummary,
    OutputPerPresentSeries,
    OutputSeries,
    QueueAging,
    RealizationSeries,
} from './types';

export interface ReadFactoryMonitorTrendsInput {
    days: number;
    now?: Date;
}

interface SectionSources {
    output: Promise<OutputSeries[]>;
    affal: Promise<AffalSummary>;
    downtime: Promise<DowntimeSummary>;
    queues: Promise<QueueAging[]>;
    realization: Promise<RealizationSeries[]>;
    onTime: Promise<OnTimeSummary>;
    outputPerPresent: Promise<OutputPerPresentSeries[]>;
}

/** Each section starts its own chain; shared queries are started once. */
function startSections(
    db: PrismaClient,
    range: RangeBounds,
    dates: readonly string[],
    now: Date,
): SectionSources {
    const executions = loadExecutionRows(db, range).then(mapExecutionRows);
    const output = executions.then((rows) => buildOutputSeries(rows, dates));
    const present = loadPresentRows(db, range).then(countPresentByDate);
    const thresholds = loadAlertThresholds(db);
    const completed = loadCompletedOrderRows(db, range).then(mapOrderRows);
    return {
        output,
        affal: Promise.all([executions, thresholds]).then(([rows, limits]) =>
            buildAffalSummary(rows, dates, limits),
        ),
        downtime: loadDowntimeRows(db, range)
            .then(mapDowntimeRows)
            .then((rows) => buildDowntimeSummary(rows, dates, now)),
        queues: loadQueueRows(db).then((rows) => buildQueueSections(rows, now)),
        realization: completed.then(buildRealization),
        onTime: completed.then((rows) => buildOnTime(rows, dates)),
        outputPerPresent: Promise.all([output, present]).then(
            ([series, presentByDate]) =>
                buildOutputPerPresent(series, presentByDate, dates),
        ),
    };
}

/** A failed read becomes UNAVAILABLE for this section only, never zero. */
async function settleSection<T>(
    name: string,
    work: Promise<T>,
): Promise<MonitorSection<T>> {
    try {
        return { status: 'AVAILABLE', data: await work };
    } catch (error) {
        logger.error('Factory monitor section unavailable', {
            section: name,
            error,
            module: 'FactoryMonitorReader',
        });
        return { status: 'UNAVAILABLE', data: null };
    }
}

export async function readFactoryMonitorTrends(
    db: PrismaClient,
    input: ReadFactoryMonitorTrendsInput,
): Promise<FactoryMonitorTrends> {
    assertFactoryMonitorDays(input.days);
    const now = input.now ?? new Date();
    const { from, to } = overviewDateRange(input.days, wibDateStringFrom(now));
    const dates = listDates(from, to);
    const sources = startSections(db, resolveRangeBounds(from, to), dates, now);
    const [
        output,
        affal,
        downtime,
        queues,
        realization,
        onTime,
        outputPerPresent,
    ] = await Promise.all([
        settleSection('output', sources.output),
        settleSection('affal', sources.affal),
        settleSection('downtime', sources.downtime),
        settleSection('queues', sources.queues),
        settleSection('realization', sources.realization),
        settleSection('onTime', sources.onTime),
        settleSection('outputPerPresent', sources.outputPerPresent),
    ]);
    return {
        generatedAt: now.toISOString(),
        from,
        to,
        output,
        affal,
        downtime,
        queues,
        realization,
        onTime,
        outputPerPresent,
    };
}
