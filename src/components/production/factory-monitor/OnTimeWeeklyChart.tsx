'use client';

import {
    Bar,
    BarChart,
    CartesianGrid,
    Legend,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import {
    CHART_AXIS_TICK,
    CHART_MARGIN,
    CHART_TOOLTIP_STYLE,
} from './chart-style';
import { formatCount } from './format';

export interface WeeklyOnTimePoint {
    label: string;
    onTime: number;
    late: number;
}

const ON_TIME_COLOR = '#10b981';
const LATE_COLOR = '#f43f5e';

/** Weekly stacked bars: on-time against late SPK, labelled by the week start. */
export function OnTimeWeeklyChart({ points }: { points: WeeklyOnTimePoint[] }) {
    return (
        <div className="min-w-0">
            <div className="h-[140px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={points} margin={CHART_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis
                            dataKey="label"
                            tick={CHART_AXIS_TICK}
                            tickLine={false}
                            axisLine={false}
                            minTickGap={16}
                        />
                        <YAxis
                            allowDecimals={false}
                            tick={CHART_AXIS_TICK}
                            tickLine={false}
                            axisLine={false}
                            width={32}
                        />
                        <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Bar
                            dataKey="onTime"
                            name="Tepat waktu"
                            stackId="weeks"
                            fill={ON_TIME_COLOR}
                        />
                        <Bar
                            dataKey="late"
                            name="Terlambat"
                            stackId="weeks"
                            fill={LATE_COLOR}
                            radius={[3, 3, 0, 0]}
                        />
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <ul className="sr-only">
                {points.map((point) => (
                    <li key={point.label}>
                        {`${point.label}: ${formatCount(point.onTime)} tepat waktu, ${formatCount(point.late)} terlambat`}
                    </li>
                ))}
            </ul>
        </div>
    );
}
