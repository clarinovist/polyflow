'use client';

import {
    Bar,
    BarChart,
    CartesianGrid,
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

export interface MonitorBarPoint {
    label: string;
    value: number;
}

interface Props {
    points: MonitorBarPoint[];
    color: string;
    formatValue: (value: number) => string;
    seriesName: string;
}

/** Mini daily bar chart for one series; the sr-only list carries the same numbers. */
export function MonitorBarChart({
    points,
    color,
    formatValue,
    seriesName,
}: Props) {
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
                            tick={CHART_AXIS_TICK}
                            tickLine={false}
                            axisLine={false}
                            width={44}
                        />
                        <Tooltip
                            formatter={(value) => formatValue(Number(value))}
                            contentStyle={CHART_TOOLTIP_STYLE}
                        />
                        <Bar
                            name={seriesName}
                            dataKey="value"
                            fill={color}
                            radius={[3, 3, 0, 0]}
                        />
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <ul className="sr-only">
                {points.map((point) => (
                    <li key={point.label}>
                        {`${point.label}: ${formatValue(point.value)}`}
                    </li>
                ))}
            </ul>
        </div>
    );
}
