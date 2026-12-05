import { getWibDayBounds } from '@/lib/utils/timezone';
import { roundTo, sumBy } from './numbers';
import type { DowntimeRankItem, DowntimeSummary } from './types';

const MS_PER_MINUTE = 60 * 1000;
const MINUTE_DECIMALS = 1;
const TOP_RANK_LIMIT = 5;
const UNSPECIFIED_REASON = 'Tanpa alasan';

export interface DowntimeIncidentInput {
    machineCode: string;
    machineName: string;
    reason: string;
    startTime: Date;
    /** null while the incident is open: it runs until now. */
    endTime: Date | null;
}

interface DayWindow {
    date: string;
    /** WIB midnight, epoch ms. */
    start: number;
    /** Next WIB midnight, capped at now (exclusive). */
    end: number;
}

interface MeasuredIncident {
    incident: DowntimeIncidentInput;
    minutesByDay: number[];
    minutes: number;
}

function dayWindows(dates: readonly string[], nowMs: number): DayWindow[] {
    return dates.map((date) => {
        const { startOfDay, endOfDay } = getWibDayBounds(date);
        return {
            date,
            start: startOfDay.getTime(),
            end: Math.min(endOfDay.getTime() + 1, nowMs),
        };
    });
}

function clippedMinutes(
    incident: DowntimeIncidentInput,
    day: DayWindow,
    nowMs: number,
): number {
    const incidentStart = incident.startTime.getTime();
    const incidentEnd = Math.min(incident.endTime?.getTime() ?? nowMs, nowMs);
    const overlap =
        Math.min(incidentEnd, day.end) - Math.max(incidentStart, day.start);
    return Math.max(0, overlap) / MS_PER_MINUTE;
}

function measureIncident(
    incident: DowntimeIncidentInput,
    windows: readonly DayWindow[],
    nowMs: number,
): MeasuredIncident {
    const minutesByDay = windows.map((day) =>
        clippedMinutes(incident, day, nowMs),
    );
    return { incident, minutesByDay, minutes: sumBy(minutesByDay, (m) => m) };
}

function machineLabel(incident: DowntimeIncidentInput): string {
    const name = incident.machineName.trim();
    return name ? `${incident.machineCode} - ${name}` : incident.machineCode;
}

function reasonLabel(incident: DowntimeIncidentInput): string {
    return incident.reason.trim() || UNSPECIFIED_REASON;
}

function rankTop(
    items: readonly MeasuredIncident[],
    labelOf: (incident: DowntimeIncidentInput) => string,
): DowntimeRankItem[] {
    const totals = new Map<string, { minutes: number; incidents: number }>();
    for (const item of items) {
        const label = labelOf(item.incident);
        const current = totals.get(label) ?? { minutes: 0, incidents: 0 };
        totals.set(label, {
            minutes: current.minutes + item.minutes,
            incidents: current.incidents + 1,
        });
    }
    return [...totals]
        .map(([label, total]) => ({
            label,
            minutes: roundTo(total.minutes, MINUTE_DECIMALS),
            incidents: total.incidents,
        }))
        .sort(
            (a, b) =>
                b.minutes - a.minutes || a.label.localeCompare(b.label, 'id'),
        )
        .slice(0, TOP_RANK_LIMIT);
}

/** Downtime clipped to each WIB day of the range; open incidents run until now. */
export function buildDowntimeSummary(
    incidents: readonly DowntimeIncidentInput[],
    dates: readonly string[],
    now: Date,
): DowntimeSummary {
    const nowMs = now.getTime();
    const windows = dayWindows(dates, nowMs);
    const measured = incidents.map((incident) =>
        measureIncident(incident, windows, nowMs),
    );
    const affected = measured.filter((item) => item.minutes > 0);
    const daily = windows.map((day, index) => ({
        date: day.date,
        minutes: roundTo(
            sumBy(measured, (item) => item.minutesByDay[index]),
            MINUTE_DECIMALS,
        ),
    }));
    return {
        totalMinutes: roundTo(
            sumBy(daily, (day) => day.minutes),
            MINUTE_DECIMALS,
        ),
        incidents: affected.length,
        daily,
        topMachines: rankTop(affected, machineLabel),
        topReasons: rankTop(affected, reasonLabel),
    };
}
