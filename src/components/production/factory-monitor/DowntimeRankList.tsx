import type { DowntimeRankItem } from '@/services/production/factory-monitor/types';
import { barPercent, formatCount, formatDurationMinutes } from './format';

const EMPTY_TEXT = 'Tidak ada downtime pada rentang ini.';

interface Props {
    title: string;
    items: DowntimeRankItem[];
}

/** Top machines or reasons by minutes; each bar is relative to the largest row. */
export function DowntimeRankList({ title, items }: Props) {
    const maxMinutes = Math.max(0, ...items.map((item) => item.minutes));
    return (
        <div className="min-w-0 space-y-2">
            <h4 className="text-xs font-semibold">{title}</h4>
            {items.length === 0 ? (
                <p className="text-xs text-muted-foreground">{EMPTY_TEXT}</p>
            ) : (
                <ul className="space-y-2">
                    {items.map((item) => (
                        <li key={item.label} className="min-w-0 space-y-1">
                            <div className="flex items-baseline justify-between gap-2 text-sm">
                                <span className="min-w-0 truncate">
                                    {item.label}
                                </span>
                                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                    {`${formatDurationMinutes(item.minutes)} · ${formatCount(item.incidents)} insiden`}
                                </span>
                            </div>
                            <div
                                className="h-2 w-full overflow-hidden rounded-full bg-muted"
                                aria-hidden="true"
                            >
                                <div
                                    className="h-full rounded-full bg-rose-500"
                                    style={{
                                        width: `${barPercent(item.minutes, maxMinutes)}%`,
                                    }}
                                />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
