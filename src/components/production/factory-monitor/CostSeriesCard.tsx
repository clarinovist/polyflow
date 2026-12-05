import type {
    CostMonthPoint,
    CostSeries,
} from '@/services/production/factory-monitor/types';
import { MonitorLineChart } from './MonitorLineChart';
import { formatCostPerUnit, formatMonthLabel, processLabel } from './format';

const RUNNING_MONTH_NOTE = '(bulan berjalan)';
const COST_COLOR = '#6366f1';

/** Latest month that produced output; null when no month did. */
function latestOutputMonth(months: CostMonthPoint[]): CostMonthPoint | null {
    const withOutput = months.filter((point) => point.quantity > 0);
    return withOutput[withOutput.length - 1] ?? null;
}

function breakdownRows(point: CostMonthPoint, conversionEnabled: boolean) {
    const rows = [
        { label: 'Bahan', value: point.materialPerUnit },
        { label: 'TK (sesi kiosk)', value: point.laborPerUnit },
        { label: 'Mesin', value: point.machinePerUnit },
    ];
    return conversionEnabled
        ? [
              ...rows,
              { label: 'Konversi jurnal', value: point.conversionPerUnit },
          ]
        : rows;
}

function LatestCost({
    point,
    unit,
    conversionEnabled,
    isRunning,
}: {
    point: CostMonthPoint;
    unit: string;
    conversionEnabled: boolean;
    isRunning: boolean;
}) {
    const monthText = isRunning
        ? `${formatMonthLabel(point.month)} ${RUNNING_MONTH_NOTE}`
        : formatMonthLabel(point.month);
    return (
        <div className="space-y-2">
            <div>
                <p className="text-2xl font-semibold tabular-nums">
                    {formatCostPerUnit(point.hppPerUnit)}
                </p>
                <p className="text-xs text-muted-foreground">{monthText}</p>
            </div>
            <ul className="space-y-1 text-xs">
                {breakdownRows(point, conversionEnabled).map((row) => (
                    <li key={row.label} className="flex justify-between gap-2">
                        <span>{row.label}</span>
                        <span className="tabular-nums">
                            {`${formatCostPerUnit(row.value)} per ${unit}`}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** One process + unit: HPP per unit by month, with the latest output month broken down. */
export function CostSeriesCard({
    series,
    conversionEnabled,
}: {
    series: CostSeries;
    conversionEnabled: boolean;
}) {
    const lastMonth = series.months[series.months.length - 1]?.month;
    const latest = latestOutputMonth(series.months);
    const points = series.months.map((point) => ({
        label: formatMonthLabel(point.month),
        value: point.hppPerUnit,
    }));
    return (
        <div className="min-w-0 space-y-3 rounded-lg border p-3">
            <p className="text-sm font-medium">
                {`${processLabel(series.process)} · Rp/${series.unit}`}
            </p>
            {latest ? (
                <LatestCost
                    point={latest}
                    unit={series.unit}
                    conversionEnabled={conversionEnabled}
                    isRunning={latest.month === lastMonth}
                />
            ) : (
                <p className="text-xs text-muted-foreground">
                    Belum ada output pada rentang ini.
                </p>
            )}
            <MonitorLineChart
                points={points}
                color={COST_COLOR}
                seriesName="HPP per unit"
                formatValue={formatCostPerUnit}
            />
        </div>
    );
}
