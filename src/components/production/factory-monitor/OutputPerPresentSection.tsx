import { formatShortDate } from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    MonitorSection,
    OutputPerPresentSeries,
} from '@/services/production/factory-monitor/types';
import { MonitorBlock } from './MonitorBlock';
import { MonitorLineChart } from './MonitorLineChart';
import { formatDecimal, seriesTitle } from './format';

const TITLE = 'Output per orang hadir';
const NOTE = 'Kasar: semua karyawan hadir dihitung, belum per bagian/shift.';
const EMPTY_TEXT = 'Belum ada output pada rentang ini.';
const LINE_COLOR = '#10b981';

function PerPresentCard({ series }: { series: OutputPerPresentSeries }) {
    const perOrang = `${series.unit}/orang`;
    const points = series.points.map((point) => ({
        label: formatShortDate(point.date),
        value: point.perPerson,
    }));
    const averageText =
        series.average === null
            ? 'belum ada data hadir'
            : `rata-rata ${formatDecimal(series.average)} ${perOrang}`;
    return (
        <div className="min-w-0 space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="min-w-0 text-sm font-medium">
                    {seriesTitle(series.process, series.unit)}
                </p>
                <p className="text-xs text-muted-foreground">{averageText}</p>
            </div>
            <MonitorLineChart
                points={points}
                color={LINE_COLOR}
                seriesName="Output per orang"
                formatValue={(value) => `${formatDecimal(value)} ${perOrang}`}
            />
        </div>
    );
}

export function OutputPerPresentSection({
    section,
}: {
    section: MonitorSection<OutputPerPresentSeries[]>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-per-present"
            title={TITLE}
            section={section}
        >
            {(series) => (
                <div className="space-y-3">
                    {series.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            {EMPTY_TEXT}
                        </p>
                    ) : (
                        series.map((item) => (
                            <PerPresentCard
                                key={`${item.process}-${item.unit}`}
                                series={item}
                            />
                        ))
                    )}
                    <p className="text-[11px] text-muted-foreground">{NOTE}</p>
                </div>
            )}
        </MonitorBlock>
    );
}
