import { describe, expect, it } from 'vitest';
import type { ShiftRosterImpact } from '@/services/hrd/shift-roster-service';
import {
    countPeriodDays,
    describeImpact,
    describeShiftSource,
    formatDay,
    formatPeriodRange,
    formatPeriodSummary,
} from '../shift-roster-format';

const impact = (overrides: Partial<ShiftRosterImpact>): ShiftRosterImpact => ({
    kind: 'REMOVED',
    employeeId: 'e1',
    employeeCode: 'EMP-1',
    employeeName: 'Ali',
    shiftName: 'Sore',
    from: '2026-12-22',
    to: '2026-12-24',
    newFrom: null,
    ...overrides,
});

describe('formatPeriodRange', () => {
    it.each([
        ['2026-12-21', '2026-12-27', '21–27 Des'],
        ['2026-12-28', '2027-01-03', '28 Des 2026–3 Jan 2027'],
        ['2026-11-28', '2026-12-03', '28 Nov–3 Des'],
        ['2026-12-21', '2026-12-21', '21 Des'],
    ])('formats %s to %s as %s', (from, to, expected) => {
        expect(formatPeriodRange(from, to)).toBe(expected);
    });

    it('returns the raw values for a date it cannot read', () => {
        expect(formatPeriodRange('besok', '2026-12-21')).toBe('besok–2026-12-21');
    });
});

describe('formatPeriodSummary', () => {
    it.each([
        ['2026-12-18', '2026-12-24', '18–24 Des 2026 (7 hari)'],
        ['2026-12-28', '2027-01-03', '28 Des 2026–3 Jan 2027 (7 hari)'],
        ['2026-11-30', '2026-12-02', '30 Nov 2026–2 Des 2026 (3 hari)'],
        ['2026-12-21', '2026-12-21', '21 Des 2026 (1 hari)'],
    ])('summarises %s to %s as %s', (from, to, expected) => {
        expect(formatPeriodSummary(from, to)).toBe(expected);
    });

    it('returns null for a reversed or unreadable period', () => {
        expect(formatPeriodSummary('2026-12-27', '2026-12-21')).toBeNull();
        expect(formatPeriodSummary('', '2026-12-21')).toBeNull();
    });
});

describe('countPeriodDays', () => {
    it('counts both ends and is not thrown off by a daylight-saving month', () => {
        expect(countPeriodDays('2026-03-01', '2026-03-31')).toBe(31);
        expect(countPeriodDays('2026-12-31', '2027-01-01')).toBe(2);
    });
});

describe('formatDay', () => {
    it('adds the year only when asked', () => {
        expect(formatDay('2026-05-03')).toBe('3 Mei');
        expect(formatDay('2026-05-03', true)).toBe('3 Mei 2026');
    });
});

describe('describeShiftSource', () => {
    it('says fixed shift without a period and names the schedule period otherwise', () => {
        expect(describeShiftSource(null)).toBe('shift tetap');
        expect(describeShiftSource({ from: '2027-01-01', to: '2027-01-07' })).toBe(
            'jadwal 1–7 Jan',
        );
    });
});

describe('describeImpact', () => {
    it('describes a removed schedule of another period', () => {
        expect(describeImpact(impact({}))).toBe('Jadwal Sore 22–24 Des dihapus');
    });

    it('describes a restarted period schedule and a restarted fixed shift', () => {
        expect(
            describeImpact(
                impact({
                    kind: 'RESTARTED',
                    from: '2026-12-23',
                    to: '2026-12-31',
                    newFrom: '2026-12-28',
                }),
            ),
        ).toBe('Jadwal Sore 23–31 Des dimulai ulang 28 Des');
        expect(
            describeImpact(
                impact({
                    kind: 'RESTARTED',
                    from: '2026-12-23',
                    to: null,
                    newFrom: '2026-12-28',
                }),
            ),
        ).toBe('Shift tetap Sore (mulai 23 Des) dimulai ulang 28 Des');
    });

    it('explains rows removed because the shift or the employee is inactive', () => {
        expect(describeImpact(impact({ kind: 'REMOVED_INACTIVE_SHIFT', shiftName: 'Lama' }))).toBe(
            'Jadwal periode ini memakai shift nonaktif (Lama), dihapus',
        );
        expect(describeImpact(impact({ kind: 'REMOVED_INACTIVE_EMPLOYEE' }))).toBe(
            'Jadwal periode ini milik karyawan nonaktif, dihapus',
        );
    });
});
