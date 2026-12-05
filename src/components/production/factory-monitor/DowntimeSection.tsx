import { formatShortDate } from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    DowntimeSummary,
    MonitorSection,
} from '@/services/production/factory-monitor/types';
import { DowntimeRankList } from './DowntimeRankList';
import { MonitorBarChart } from './MonitorBarChart';
import { MonitorBlock } from './MonitorBlock';
import { MonitorStat } from './MonitorStat';
import { formatCount, formatDurationMinutes } from './format';

const TITLE = 'Downtime mesin';
const BAR_COLOR = '#f43f5e';

function DowntimeBody({ downtime }: { downtime: DowntimeSummary }) {
    const daily = downtime.daily.map((point) => ({
        label: formatShortDate(point.date),
        value: point.minutes,
    }));
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                <MonitorStat
                    label="Total durasi"
                    value={formatDurationMinutes(downtime.totalMinutes)}
                />
                <MonitorStat
                    label="Insiden"
                    value={formatCount(downtime.incidents)}
                />
            </div>
            <MonitorBarChart
                points={daily}
                color={BAR_COLOR}
                seriesName="Downtime"
                formatValue={(value) => `${formatCount(value)} menit`}
            />
            <DowntimeRankList
                title="Mesin teratas"
                items={downtime.topMachines}
            />
            <DowntimeRankList
                title="Alasan teratas"
                items={downtime.topReasons}
            />
        </div>
    );
}

export function DowntimeSection({
    section,
}: {
    section: MonitorSection<DowntimeSummary>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-downtime"
            title={TITLE}
            section={section}
        >
            {(downtime) => <DowntimeBody downtime={downtime} />}
        </MonitorBlock>
    );
}
