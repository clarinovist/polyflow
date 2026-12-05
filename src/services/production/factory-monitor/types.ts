import type { ProcessKey } from '@/lib/production/process-keys';

/**
 * Shared contract for the non-operational factory monitor (Kepala Pabrik +
 * Admin) on Wawasan Produksi Mobile. Plan:
 * docs/plan/2026-12-05-factory-monitor-insights.md (local).
 *
 * Units are never summed across processes or units: every quantity series is
 * keyed by process + unit (product primary unit).
 */

export type MonitorSection<T> =
    | { status: 'AVAILABLE'; data: T }
    | { status: 'UNAVAILABLE'; data: null };

/** One process + unit series key, e.g. EXTRUSION|KG. */
export interface ProcessUnit {
    process: ProcessKey;
    unit: string;
}

// ---------- Fase 1 ----------

export interface DailyOutputPoint {
    /** WIB business date YYYY-MM-DD. */
    date: string;
    quantity: number;
}

export interface OutputSeries extends ProcessUnit {
    total: number;
    /** Every date of the range, 0 when nothing was produced that day. */
    points: DailyOutputPoint[];
}

export interface DowntimeRankItem {
    label: string;
    minutes: number;
    incidents: number;
}

export interface DowntimeSummary {
    totalMinutes: number;
    incidents: number;
    /** Every date of the range; minutes clipped to that WIB day. */
    daily: Array<{ date: string; minutes: number }>;
    /** Top 5 by minutes, label = machine code (and name when present). */
    topMachines: DowntimeRankItem[];
    /** Top 5 by minutes, label = reason text as recorded. */
    topReasons: DowntimeRankItem[];
}

export type QueueAgeBucket = 'UP_TO_1' | 'DAYS_2_3' | 'DAYS_4_7' | 'OVER_7';

export interface QueueAging {
    key: 'MATERIAL_ORDER' | 'PURCHASE_REQUEST' | 'PURCHASE_ORDER';
    label: string;
    total: number;
    buckets: Record<QueueAgeBucket, number>;
    /** Age in whole days of the oldest waiting item; null when empty. */
    oldestDays: number | null;
}

// ---------- Fase 2 ----------

export interface AffalSeries {
    process: ProcessKey;
    produced: number;
    affal: number;
    /** affal / (produced + affal) * 100; null when both are 0. */
    rate: number | null;
    level: 'OK' | 'WARNING' | 'ANOMALY' | 'NONE';
    /** Every date of the range; rate null on days without output or affal. */
    daily: Array<{ date: string; rate: number | null }>;
}

export interface AffalSummary {
    warningPercent: number;
    anomalyPercent: number;
    processes: AffalSeries[];
}

export interface RealizationSeries extends ProcessUnit {
    orders: number;
    planned: number;
    actual: number;
    /** actual / planned * 100; null when planned is 0. */
    rate: number | null;
    /** SPK counts by realisation: >= 100%, 90-<100%, < 90%. */
    atOrAbove100: number;
    between90And100: number;
    below90: number;
}

export interface OnTimeSummary {
    /** COMPLETED SPK with actualEndDate in range. */
    completed: number;
    /** Completed SPK that have a plannedEndDate (the measurable ones). */
    measured: number;
    onTime: number;
    late: number;
    /** Completed SPK without plannedEndDate: excluded, shown as a note. */
    withoutPlan: number;
    /** onTime / measured * 100; null when measured is 0. */
    rate: number | null;
    /** Weekly (Monday-start WIB week) on-time counts for the chart. */
    weekly: Array<{ weekStart: string; onTime: number; late: number }>;
}

export interface OutputPerPresentSeries extends ProcessUnit {
    /** Every date of the range; perPerson null when present is 0. */
    points: Array<{ date: string; present: number; perPerson: number | null }>;
    /** Range output / sum of daily present (days with present > 0); null if none. */
    average: number | null;
}

export interface FactoryMonitorTrends {
    generatedAt: string;
    from: string;
    to: string;
    output: MonitorSection<OutputSeries[]>;
    downtime: MonitorSection<DowntimeSummary>;
    queues: MonitorSection<QueueAging[]>;
    affal: MonitorSection<AffalSummary>;
    realization: MonitorSection<RealizationSeries[]>;
    onTime: MonitorSection<OnTimeSummary>;
    outputPerPresent: MonitorSection<OutputPerPresentSeries[]>;
}

// ---------- Fase 3 (Admin only; never sent to Kepala Pabrik) ----------

export interface CostMonthPoint {
    /** YYYY-MM */
    month: string;
    quantity: number;
    orders: number;
    /** Rupiah per unit; null when quantity is 0. */
    hppPerUnit: number | null;
    materialPerUnit: number | null;
    /** Session (kiosk hours x rate) labour per unit. */
    laborPerUnit: number | null;
    machinePerUnit: number | null;
    /** Journal conversion cost per unit (tenant setting); 0 when disabled. */
    conversionPerUnit: number | null;
}

export interface CostSeries extends ProcessUnit {
    months: CostMonthPoint[];
}

export interface FactoryMonitorCosts {
    generatedAt: string;
    /** Months oldest first; the last one is the running month. */
    months: string[];
    /** Whether the tenant books conversion cost from journals (per month). */
    conversionEnabled: boolean;
    series: CostSeries[];
}
