import { describe, expect, it } from 'vitest';
import {
    buildDowntimeSummary,
    type DowntimeIncidentInput,
} from '../downtime-trends';

const NOW = new Date('2026-12-03T03:00:00.000Z');
const DATES = ['2026-12-01', '2026-12-02', '2026-12-03'];

function incident(
    overrides: Partial<DowntimeIncidentInput> = {},
): DowntimeIncidentInput {
    return {
        machineCode: 'M1',
        machineName: 'Mixer',
        reason: 'Ganti pisau',
        // 22:00 WIB on 1 Dec until 09:00 WIB on 2 Dec.
        startTime: new Date('2026-12-01T15:00:00.000Z'),
        endTime: new Date('2026-12-02T02:00:00.000Z'),
        ...overrides,
    };
}

describe('buildDowntimeSummary clipping', () => {
    it('splits an incident across the WIB days it touches', () => {
        const summary = buildDowntimeSummary([incident()], DATES, NOW);

        expect(summary.daily).toEqual([
            { date: '2026-12-01', minutes: 120 },
            { date: '2026-12-02', minutes: 540 },
            { date: '2026-12-03', minutes: 0 },
        ]);
        expect(summary).toMatchObject({ totalMinutes: 660, incidents: 1 });
    });

    it('runs an open incident until now', () => {
        const summary = buildDowntimeSummary(
            [
                incident({
                    machineCode: 'M2',
                    machineName: '',
                    reason: '   ',
                    // 08:00 WIB on 3 Dec, still open at 10:00 WIB.
                    startTime: new Date('2026-12-03T01:00:00.000Z'),
                    endTime: null,
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary.daily[2]).toEqual({ date: '2026-12-03', minutes: 120 });
        expect(summary.topMachines).toEqual([
            { label: 'M2', minutes: 120, incidents: 1 },
        ]);
        expect(summary.topReasons).toEqual([
            { label: 'Tanpa alasan', minutes: 120, incidents: 1 },
        ]);
    });

    it('caps a closed incident that ends after now at now', () => {
        const summary = buildDowntimeSummary(
            [
                incident({
                    startTime: new Date('2026-12-03T01:00:00.000Z'),
                    endTime: new Date('2026-12-03T09:00:00.000Z'),
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary.totalMinutes).toBe(120);
    });

    it('counts a full WIB day as 1440 minutes', () => {
        const summary = buildDowntimeSummary(
            [
                incident({
                    // 00:00 WIB on 1 Dec until 00:00 WIB on 2 Dec.
                    startTime: new Date('2026-11-30T17:00:00.000Z'),
                    endTime: new Date('2026-12-01T17:00:00.000Z'),
                }),
            ],
            ['2026-12-01'],
            new Date('2026-12-05T03:00:00.000Z'),
        );

        expect(summary.daily).toEqual([{ date: '2026-12-01', minutes: 1440 }]);
    });

    it('returns an empty summary when there are no dates', () => {
        expect(buildDowntimeSummary([incident()], [], NOW)).toEqual({
            totalMinutes: 0,
            incidents: 0,
            daily: [],
            topMachines: [],
            topReasons: [],
        });
    });
});

describe('buildDowntimeSummary incidents and ranking', () => {
    it('ignores incidents outside the range and clamps reversed times to zero', () => {
        const summary = buildDowntimeSummary(
            [
                incident({
                    startTime: new Date('2026-11-29T03:00:00.000Z'),
                    endTime: new Date('2026-11-29T04:00:00.000Z'),
                }),
                incident({
                    startTime: new Date('2026-12-01T05:00:00.000Z'),
                    endTime: new Date('2026-12-01T04:00:00.000Z'),
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary).toMatchObject({
            totalMinutes: 0,
            incidents: 0,
            topMachines: [],
            topReasons: [],
        });
    });

    it('groups repeat incidents of one machine and counts them', () => {
        const summary = buildDowntimeSummary(
            [
                incident(),
                incident({
                    startTime: new Date('2026-12-03T01:00:00.000Z'),
                    endTime: new Date('2026-12-03T02:00:00.000Z'),
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary.topMachines).toEqual([
            { label: 'M1 - Mixer', minutes: 720, incidents: 2 },
        ]);
        expect(summary.daily[2].minutes).toBe(60);
    });

    it('trims reasons and ranks them by minutes', () => {
        const summary = buildDowntimeSummary(
            [
                incident({ reason: '  Ganti pisau  ' }),
                incident({
                    machineCode: 'M2',
                    machineName: '',
                    reason: '',
                    startTime: new Date('2026-12-03T01:00:00.000Z'),
                    endTime: null,
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary.topReasons).toEqual([
            { label: 'Ganti pisau', minutes: 660, incidents: 1 },
            { label: 'Tanpa alasan', minutes: 120, incidents: 1 },
        ]);
    });

    it('keeps the top five machines, ties broken by label', () => {
        const sixMachines = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map(
            (code, index) =>
                incident({
                    machineCode: code,
                    machineName: '',
                    startTime: new Date(Date.UTC(2026, 11, 1, 1 + index)),
                    endTime: new Date(Date.UTC(2026, 11, 1, 2 + index)),
                }),
        );
        const summary = buildDowntimeSummary(
            [
                ...sixMachines,
                incident({
                    machineCode: 'Z9',
                    machineName: 'Besar',
                    startTime: new Date('2026-12-01T10:00:00.000Z'),
                    endTime: new Date('2026-12-01T12:00:00.000Z'),
                }),
            ],
            DATES,
            NOW,
        );

        expect(summary.topMachines.map((item) => item.label)).toEqual([
            'Z9 - Besar',
            'A1',
            'A2',
            'A3',
            'A4',
        ]);
    });
});
