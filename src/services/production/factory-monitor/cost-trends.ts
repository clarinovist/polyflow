import type { PrismaClient } from '@prisma/client';
import { ValidationError } from '@/lib/errors/errors';
import {
    CostingService,
    type PeriodCostReport,
    type ProductionCost,
} from '@/services/accounting/costing-service';
import {
    PROCESS_KEYS,
    processKeyFromCategory,
    type ProcessKey,
} from '@/lib/production/process-keys';
import { getWibMonthBounds, toBusinessDateString } from '@/lib/utils/timezone';
import type {
    CostMonthPoint,
    CostSeries,
    FactoryMonitorCosts,
    ProcessUnit,
} from './types';

export const DEFAULT_COST_MONTHS = 6;
const MIN_COST_MONTHS = 1;
const MAX_COST_MONTHS = 12;
const MONTHS_PER_YEAR = 12;
const PER_UNIT_SCALE = 100;
/** Unit label for a cost row whose SPK cannot be joined to its BOM. */
export const UNKNOWN_UNIT = 'TANPA SATUAN';

export interface FactoryCostRow {
    materialCost: number;
    laborCost: number;
    machineCost: number;
    overheadCost: number;
    totalCost: number;
    quantityProduced: number;
    category: string | null;
    unit: string;
}

export interface FactoryCostMonth {
    /** YYYY-MM */
    month: string;
    costs: FactoryCostRow[];
}

export type CostReportReader = (
    start: Date,
    end: Date,
) => Promise<PeriodCostReport>;

export interface ReadFactoryMonitorCostsOptions {
    months?: number;
    now?: Date;
    costReport?: CostReportReader;
}

interface CostTotals {
    quantity: number;
    material: number;
    labor: number;
    machine: number;
    overhead: number;
    total: number;
}

interface KeyedCostRow {
    month: string;
    series: ProcessUnit;
    row: FactoryCostRow;
}

interface OrderProcessInfo {
    category: string | null;
    unit: string;
}

interface MonthReport {
    month: string;
    report: PeriodCostReport;
}

const EMPTY_TOTALS: CostTotals = {
    quantity: 0,
    material: 0,
    labor: 0,
    machine: 0,
    overhead: 0,
    total: 0,
};

// Wrapper, not the bare method: getPeriodCostReport reads `this`.
const defaultCostReport: CostReportReader = (start, end) =>
    CostingService.getPeriodCostReport(start, end);

function formatMonthKey(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
}

/** Last `count` WIB months ending with the running month, oldest first. */
export function listRecentMonths(count: number, now: Date): string[] {
    const [year, month] = toBusinessDateString(now).split('-').map(Number);
    const currentIndex = year * MONTHS_PER_YEAR + (month - 1);
    return Array.from({ length: count }, (_, position) => {
        const index = currentIndex - (count - 1 - position);
        return formatMonthKey(
            Math.floor(index / MONTHS_PER_YEAR),
            (index % MONTHS_PER_YEAR) + 1,
        );
    });
}

function hasOutput(row: FactoryCostRow): boolean {
    return row.quantityProduced > 0;
}

function toProcessUnit(row: FactoryCostRow): ProcessUnit {
    return { process: processKeyFromCategory(row.category), unit: row.unit };
}

function seriesId({ process, unit }: ProcessUnit): string {
    return `${process}|${unit}`;
}

function keyCostRows(monthRows: FactoryCostMonth[]): KeyedCostRow[] {
    return monthRows.flatMap(({ month, costs }) =>
        costs
            .filter(hasOutput)
            .map((row) => ({ month, series: toProcessUnit(row), row })),
    );
}

function uniqueSeries(keys: ProcessUnit[]): ProcessUnit[] {
    const byId = new Map(keys.map((key) => [seriesId(key), key] as const));
    return [...byId.values()];
}

function addRowTotals(acc: CostTotals, row: FactoryCostRow): CostTotals {
    return {
        quantity: acc.quantity + row.quantityProduced,
        material: acc.material + row.materialCost,
        labor: acc.labor + row.laborCost,
        machine: acc.machine + row.machineCost,
        overhead: acc.overhead + row.overheadCost,
        total: acc.total + row.totalCost,
    };
}

function toPerUnit(amount: number, quantity: number): number | null {
    if (quantity <= 0) return null;
    return Math.round((amount / quantity) * PER_UNIT_SCALE) / PER_UNIT_SCALE;
}

function toMonthPoint(month: string, rows: FactoryCostRow[]): CostMonthPoint {
    const totals = rows.reduce(addRowTotals, EMPTY_TOTALS);
    const perUnit = (amount: number) => toPerUnit(amount, totals.quantity);
    return {
        month,
        quantity: totals.quantity,
        orders: rows.length,
        hppPerUnit: perUnit(totals.total),
        materialPerUnit: perUnit(totals.material),
        laborPerUnit: perUnit(totals.labor),
        machinePerUnit: perUnit(totals.machine),
        conversionPerUnit: perUnit(totals.overhead),
    };
}

function rowsOfSeriesInMonth(
    keyedRows: KeyedCostRow[],
    series: ProcessUnit,
    month: string,
): FactoryCostRow[] {
    const id = seriesId(series);
    return keyedRows
        .filter(
            (keyed) => keyed.month === month && seriesId(keyed.series) === id,
        )
        .map((keyed) => keyed.row);
}

function buildSeries(
    series: ProcessUnit,
    months: string[],
    keyedRows: KeyedCostRow[],
): CostSeries {
    return {
        ...series,
        months: months.map((month) =>
            toMonthPoint(month, rowsOfSeriesInMonth(keyedRows, series, month)),
        ),
    };
}

function processRank(process: ProcessKey): number {
    return PROCESS_KEYS.indexOf(process);
}

function totalQuantity(series: CostSeries): number {
    return series.months.reduce((sum, point) => sum + point.quantity, 0);
}

function compareSeries(a: CostSeries, b: CostSeries): number {
    return (
        processRank(a.process) - processRank(b.process) ||
        totalQuantity(b) - totalQuantity(a) ||
        a.unit.localeCompare(b.unit)
    );
}

/**
 * Per process + unit cost series, one point per month. Rows with no output
 * are excluded. Per-unit values are weighted (sum cost / sum quantity).
 */
export function buildCostSeries(monthRows: FactoryCostMonth[]): CostSeries[] {
    const months = monthRows.map(({ month }) => month);
    const keyedRows = keyCostRows(monthRows);
    const keys = uniqueSeries(keyedRows.map(({ series }) => series));
    return keys
        .map((key) => buildSeries(key, months, keyedRows))
        .sort(compareSeries);
}

function assertSupportedMonthCount(months: number): void {
    if (
        Number.isInteger(months) &&
        months >= MIN_COST_MONTHS &&
        months <= MAX_COST_MONTHS
    ) {
        return;
    }
    throw new ValidationError('Rentang bulan tidak didukung', { months });
}

function readMonthBounds(monthKey: string) {
    const [year, month] = monthKey.split('-').map(Number);
    return getWibMonthBounds(year, month);
}

async function readMonthReport(
    month: string,
    costReport: CostReportReader,
): Promise<MonthReport> {
    const { start, end } = readMonthBounds(month);
    return { month, report: await costReport(start, end) };
}

/**
 * Only SPK completed in the month: a running SPK carries its cumulative cost
 * into every month it is touched, which would count it twice in a trend.
 */
function completedCosts(report: MonthReport['report']): ProductionCost[] {
    return report.costs.filter((cost) => cost.status === 'COMPLETED');
}

function collectOrderIds(reports: MonthReport[]): string[] {
    const ids = reports.flatMap(({ report }) =>
        completedCosts(report).map((cost) => cost.productionOrderId),
    );
    return [...new Set(ids)];
}

async function readOrderProcessUnits(
    db: Pick<PrismaClient, 'productionOrder'>,
    orderIds: string[],
): Promise<Map<string, OrderProcessInfo>> {
    if (orderIds.length === 0) return new Map();
    const orders = await db.productionOrder.findMany({
        where: { id: { in: orderIds } },
        select: {
            id: true,
            bom: {
                select: {
                    category: true,
                    productVariant: { select: { primaryUnit: true } },
                },
            },
        },
    });
    return new Map(
        orders.map(
            (order) =>
                [
                    order.id,
                    {
                        category: order.bom.category,
                        unit: order.bom.productVariant.primaryUnit,
                    },
                ] as const,
        ),
    );
}

function toFactoryCostRow(
    cost: ProductionCost,
    info: OrderProcessInfo | undefined,
): FactoryCostRow {
    return {
        materialCost: cost.materialCost,
        laborCost: cost.laborCost,
        machineCost: cost.machineCost,
        overheadCost: cost.overheadCost,
        totalCost: cost.totalCost,
        quantityProduced: cost.quantityProduced,
        category: info?.category ?? null,
        unit: info?.unit ?? UNKNOWN_UNIT,
    };
}

/**
 * Admin-only HPP per unit for the trailing `months` WIB months. Each month
 * uses the same period cost report as Laporan HPP.
 */
export async function readFactoryMonitorCosts(
    db: Pick<PrismaClient, 'productionOrder'>,
    options: ReadFactoryMonitorCostsOptions = {},
): Promise<FactoryMonitorCosts> {
    const monthCount = options.months ?? DEFAULT_COST_MONTHS;
    assertSupportedMonthCount(monthCount);
    const now = options.now ?? new Date();
    const costReport = options.costReport ?? defaultCostReport;
    const monthKeys = listRecentMonths(monthCount, now);
    // Sequential on purpose: each month report runs per-order cost queries.
    const reports: MonthReport[] = [];
    for (const month of monthKeys) {
        reports.push(await readMonthReport(month, costReport));
    }
    const processUnits = await readOrderProcessUnits(
        db,
        collectOrderIds(reports),
    );
    const monthRows: FactoryCostMonth[] = reports.map(({ month, report }) => ({
        month,
        costs: completedCosts(report).map((cost) =>
            toFactoryCostRow(cost, processUnits.get(cost.productionOrderId)),
        ),
    }));
    return {
        generatedAt: now.toISOString(),
        months: monthKeys,
        conversionEnabled: reports.some(
            ({ report }) => report.conversion.enabled,
        ),
        series: buildCostSeries(monthRows),
    };
}
