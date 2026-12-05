import { formatShortDate } from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    MonitorSection,
    OutputSeries,
} from '@/services/production/factory-monitor/types';
import { MonitorBarChart } from './MonitorBarChart';
import { MonitorBlock } from './MonitorBlock';
import { formatCount, seriesTitle } from './format';

const TITLE = 'Output harian per proses';
const EMPTY_TEXT = 'Belum ada output pada rentang ini.';
const UNIT_NOTE = 'Satuan berbeda tidak dijumlahkan.';
const BAR_COLOR = '#6366f1';

function OutputSeriesCard({ series }: { series: OutputSeries }) {
    const points = series.points.map((point) => ({
        label: formatShortDate(point.date),
        value: point.quantity,
    }));
    return (
        <div className="min-w-0 space-y-2 rounded-lg border p-3">
            <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-medium">
                    {seriesTitle(series.process, series.unit)}
                </p>
                <p className="shrink-0 text-sm font-semibold tabular-nums">
                    {`${formatCount(series.total)} ${series.unit}`}
                </p>
            </div>
            <MonitorBarChart
                points={points}
                color={BAR_COLOR}
                seriesName="Output"
                formatValue={(value) => `${formatCount(value)} ${series.unit}`}
            />
        </div>
    );
}

export function OutputTrendSection({
    section,
}: {
    section: MonitorSection<OutputSeries[]>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-output"
            title={TITLE}
            section={section}
        >
            {(series) =>
                series.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {EMPTY_TEXT}
                    </p>
                ) : (
                    <div className="space-y-3">
                        {series.map((item) => (
                            <OutputSeriesCard
                                key={`${item.process}-${item.unit}`}
                                series={item}
                            />
                        ))}
                        <p className="text-[11px] text-muted-foreground">
                            {UNIT_NOTE}
                        </p>
                    </div>
                )
            }
        </MonitorBlock>
    );
}
