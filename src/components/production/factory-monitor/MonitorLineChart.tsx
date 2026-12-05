'use client';

import {
    CartesianGrid,
    Line,
    LineChart,
    ReferenceLine,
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

export interface MonitorLinePoint {
    label: string;
    value: number | null;
}

export interface MonitorReferenceLine {
    value: number;
    label: string;
    color: string;
}

interface Props {
    points: MonitorLinePoint[];
    color: string;
    formatValue: (value: number) => string;
    seriesName: string;
    referenceLines?: MonitorReferenceLine[];
}

/** Mini line chart; a null point leaves a gap instead of dropping to zero. */
export function MonitorLineChart({
    points,
    color,
    formatValue,
    referenceLines = [],
    seriesName,
}: Props) {
    return (
        <div className="min-w-0">
            <div className="h-[140px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={points} margin={CHART_MARGIN}>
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
                        {referenceLines.map((line) => (
                            <ReferenceLine
                                key={line.label}
                                y={line.value}
                                stroke={line.color}
                                strokeDasharray="4 4"
                                ifOverflow="extendDomain"
                                label={{
                                    value: line.label,
                                    position: 'insideTopRight',
                                    fontSize: 10,
                                    fill: line.color,
                                }}
                            />
                        ))}
                        <Line
                            type="monotone"
                            name={seriesName}
                            dataKey="value"
                            stroke={color}
                            strokeWidth={2}
                            dot={false}
                            connectNulls={false}
                        />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <ul className="sr-only">
                {points.map((point) => (
                    <li key={point.label}>
                        {`${point.label}: `}
                        {point.value === null
                            ? 'tidak ada data'
                            : formatValue(point.value)}
                    </li>
                ))}
            </ul>
        </div>
    );
}
