'use client';

import {
    Bar,
    CartesianGrid,
    ComposedChart,
    Legend,
    Line,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import type { AttendanceOverviewDay } from '@/actions/hrd/attendance-overview';
import { formatRate, formatShortDate } from './attendance-overview-format';

interface Props {
    days: AttendanceOverviewDay[];
}

/** Daily present employees against the active headcount of that day. */
export function AttendanceHeadcountChart({ days }: Props) {
    return (
        <div className="min-w-0">
            <div className="h-[240px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={days} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis
                            dataKey="date"
                            tickFormatter={formatShortDate}
                            tick={{ fontSize: 11 }}
                            tickLine={false}
                            axisLine={false}
                            minTickGap={16}
                        />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                        <Tooltip
                            labelFormatter={(label) => formatShortDate(String(label))}
                            formatter={(value, name, item) => {
                                const day = item?.payload as AttendanceOverviewDay | undefined;
                                if (item?.dataKey === 'present' && day) {
                                    return [`${value} (${formatRate(day.attendanceRate)})`, String(name)];
                                }
                                return [String(value), String(name)];
                            }}
                            contentStyle={{ borderRadius: '8px', fontSize: '12px' }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar dataKey="present" name="Hadir" fill="#10b981" radius={[4, 4, 0, 0]} />
                        <Line
                            type="stepAfter"
                            dataKey="eligibleHeadcount"
                            name="Total karyawan"
                            stroke="#64748b"
                            strokeWidth={2}
                            strokeDasharray="5 4"
                            dot={false}
                        />
                    </ComposedChart>
                </ResponsiveContainer>
            </div>
            <ul className="sr-only">
                {days.map((day) => (
                    <li key={day.date}>
                        {day.date}: hadir {day.present} dari {day.eligibleHeadcount ?? 0} karyawan (
                        {formatRate(day.attendanceRate)})
                    </li>
                ))}
            </ul>
        </div>
    );
}
