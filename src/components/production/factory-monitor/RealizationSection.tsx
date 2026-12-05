import { formatRate } from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    MonitorSection,
    RealizationSeries,
} from '@/services/production/factory-monitor/types';
import { MonitorBlock } from './MonitorBlock';
import { formatCount, seriesTitle } from './format';

const TITLE = 'Realisasi vs rencana SPK';
const EMPTY_TEXT = 'Belum ada SPK selesai pada rentang ini.';

const BANDS: Array<{
    key: 'atOrAbove100' | 'between90And100' | 'below90';
    label: string;
    className: string;
}> = [
    {
        key: 'atOrAbove100',
        label: '≥100%',
        className:
            'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
    },
    {
        key: 'between90And100',
        label: '90–<100%',
        className:
            'bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
    },
    {
        key: 'below90',
        label: '<90%',
        className:
            'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200',
    },
];

function RealizationCard({ series }: { series: RealizationSeries }) {
    return (
        <div className="min-w-0 space-y-2 rounded-lg border p-3">
            <p className="text-sm font-medium">
                {seriesTitle(series.process, series.unit)}
            </p>
            <p className="text-2xl font-semibold tabular-nums">
                {formatRate(series.rate)}
            </p>
            <p className="text-xs text-muted-foreground">
                {`aktual ${formatCount(series.actual)} dari rencana ${formatCount(series.planned)} (${formatCount(series.orders)} SPK)`}
            </p>
            <ul className="flex flex-wrap gap-2 text-xs">
                {BANDS.map((band) => (
                    <li
                        key={band.key}
                        className={`rounded-full px-2 py-1 ${band.className}`}
                    >
                        {`${band.label}: ${formatCount(series[band.key])}`}
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function RealizationSection({
    section,
}: {
    section: MonitorSection<RealizationSeries[]>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-realization"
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
                            <RealizationCard
                                key={`${item.process}-${item.unit}`}
                                series={item}
                            />
                        ))}
                    </div>
                )
            }
        </MonitorBlock>
    );
}
