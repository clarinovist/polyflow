import type {
    MonitorSection,
    QueueAging,
    QueueAgeBucket,
} from '@/services/production/factory-monitor/types';
import { MonitorBlock } from './MonitorBlock';
import { barPercent, formatCount, formatDays } from './format';

const TITLE = 'Antrean tertahan';
const EMPTY_TEXT = 'Tidak ada yang menunggu';

const BUCKETS: Array<{
    key: QueueAgeBucket;
    label: string;
    className: string;
}> = [
    { key: 'UP_TO_1', label: '≤1 hari', className: 'bg-emerald-500' },
    { key: 'DAYS_2_3', label: '2–3 hari', className: 'bg-amber-500' },
    { key: 'DAYS_4_7', label: '4–7 hari', className: 'bg-orange-500' },
    { key: 'OVER_7', label: '>7 hari', className: 'bg-rose-500' },
];

function QueueBuckets({ queue }: { queue: QueueAging }) {
    return (
        <>
            <p className="text-xs text-muted-foreground">
                {`terlama ${formatDays(queue.oldestDays)}`}
            </p>
            <div
                className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
                aria-hidden="true"
            >
                {BUCKETS.map((bucket) => (
                    <div
                        key={bucket.key}
                        className={bucket.className}
                        style={{
                            width: `${barPercent(queue.buckets[bucket.key], queue.total)}%`,
                        }}
                    />
                ))}
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {BUCKETS.map((bucket) => (
                    <li key={bucket.key}>
                        {`${bucket.label}: ${formatCount(queue.buckets[bucket.key])}`}
                    </li>
                ))}
            </ul>
        </>
    );
}

function QueueRow({ queue }: { queue: QueueAging }) {
    return (
        <div className="min-w-0 space-y-2 rounded-lg border p-3">
            <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 text-sm font-medium">{queue.label}</p>
                {queue.total > 0 ? (
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                        {`${formatCount(queue.total)} menunggu`}
                    </p>
                ) : null}
            </div>
            {queue.total === 0 ? (
                <p className="text-xs text-muted-foreground">{EMPTY_TEXT}</p>
            ) : (
                <QueueBuckets queue={queue} />
            )}
        </div>
    );
}

export function QueueAgingSection({
    section,
}: {
    section: MonitorSection<QueueAging[]>;
}) {
    return (
        <MonitorBlock
            id="factory-monitor-queues"
            title={TITLE}
            section={section}
        >
            {(queues) => (
                <div className="space-y-3">
                    {queues.map((queue) => (
                        <QueueRow key={queue.key} queue={queue} />
                    ))}
                </div>
            )}
        </MonitorBlock>
    );
}
