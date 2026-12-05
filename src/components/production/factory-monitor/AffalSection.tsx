import {
    formatRate,
    formatShortDate,
} from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    AffalSeries,
    AffalSummary,
    MonitorSection,
} from '@/services/production/factory-monitor/types';
import { MonitorBlock } from './MonitorBlock';
import {
    MonitorLineChart,
    type MonitorReferenceLine,
} from './MonitorLineChart';
import { processLabel } from './format';

const TITLE = '% affal per proses';
const NOTE =
    '% affal = affal ÷ (output + affal), sama dengan Analitik Produksi. Jumlah mentahnya tidak ditampilkan karena satu proses bisa memakai beberapa satuan.';
const EMPTY_TEXT = 'Belum ada output atau affal pada rentang ini.';
const LINE_COLOR = '#0ea5e9';
const WARNING_COLOR = '#f59e0b';
const ANOMALY_COLOR = '#f43f5e';

const LEVEL_BADGE: Record<
    AffalSeries['level'],
    { label: string; className: string }
> = {
    OK: {
        label: 'Normal',
        className:
            'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
    },
    WARNING: {
        label: 'Peringatan',
        className:
            'bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
    },
    ANOMALY: {
        label: 'Anomali',
        className:
            'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200',
    },
    NONE: { label: '—', className: 'bg-muted text-muted-foreground' },
};

function AffalProcessCard({
    series,
    warningPercent,
    anomalyPercent,
}: {
    series: AffalSeries;
    warningPercent: number;
    anomalyPercent: number;
}) {
    const badge = LEVEL_BADGE[series.level];
    const points = series.daily.map((point) => ({
        label: formatShortDate(point.date),
        value: point.rate,
    }));
    const referenceLines: MonitorReferenceLine[] = [
        {
            value: warningPercent,
            label: `Peringatan ${formatRate(warningPercent)}`,
            color: WARNING_COLOR,
        },
        {
            value: anomalyPercent,
            label: `Anomali ${formatRate(anomalyPercent)}`,
            color: ANOMALY_COLOR,
        },
    ];
    return (
        <div className="min-w-0 space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                    {processLabel(series.process)}
                </p>
                <div className="flex items-center gap-2">
                    <span className="text-lg font-semibold tabular-nums">
                        {formatRate(series.rate)}
                    </span>
                    <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                    >
                        {badge.label}
                    </span>
                </div>
            </div>
            <MonitorLineChart
                points={points}
                color={LINE_COLOR}
                seriesName="% affal"
                formatValue={formatRate}
                referenceLines={referenceLines}
            />
        </div>
    );
}

export function AffalSection({
    section,
}: {
    section: MonitorSection<AffalSummary>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-affal"
            title={TITLE}
            section={section}
        >
            {(affal) => (
                <div className="space-y-3">
                    {affal.processes.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            {EMPTY_TEXT}
                        </p>
                    ) : (
                        affal.processes.map((series) => (
                            <AffalProcessCard
                                key={series.process}
                                series={series}
                                warningPercent={affal.warningPercent}
                                anomalyPercent={affal.anomalyPercent}
                            />
                        ))
                    )}
                    <p className="text-[11px] text-muted-foreground">{NOTE}</p>
                </div>
            )}
        </MonitorBlock>
    );
}
