import {
    formatRate,
    formatShortDate,
} from '@/components/hrd/dashboard/attendance-overview-format';
import type {
    MonitorSection,
    OnTimeSummary,
} from '@/services/production/factory-monitor/types';
import { MonitorBlock } from './MonitorBlock';
import { MonitorStat } from './MonitorStat';
import { OnTimeWeeklyChart } from './OnTimeWeeklyChart';
import { formatCount } from './format';

const TITLE = 'SPK tepat waktu';
const EMPTY_TEXT = 'Belum ada SPK selesai yang punya rencana selesai.';

function OnTimeBody({ summary }: { summary: OnTimeSummary }) {
    const weekly = summary.weekly.map((week) => ({
        label: formatShortDate(week.weekStart),
        onTime: week.onTime,
        late: week.late,
    }));
    return (
        <div className="space-y-3">
            {summary.measured === 0 ? (
                <p className="text-sm text-muted-foreground">{EMPTY_TEXT}</p>
            ) : (
                <>
                    <MonitorStat
                        label="Tepat waktu"
                        value={formatRate(summary.rate)}
                        hint={`${formatCount(summary.onTime)} dari ${formatCount(summary.measured)} SPK selesai tepat waktu`}
                    />
                    <OnTimeWeeklyChart points={weekly} />
                </>
            )}
            {summary.withoutPlan > 0 ? (
                <p className="text-xs text-muted-foreground">
                    {`${formatCount(summary.withoutPlan)} SPK tanpa rencana selesai tidak dinilai.`}
                </p>
            ) : null}
        </div>
    );
}

export function OnTimeSection({
    section,
}: {
    section: MonitorSection<OnTimeSummary>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-ontime"
            title={TITLE}
            section={section}
        >
            {(summary) => <OnTimeBody summary={summary} />}
        </MonitorBlock>
    );
}
