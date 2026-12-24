import { describe, it, expect } from 'vitest';
import {
    assertEntryDate,
    assertNotInFuture,
    findSameDayConflict,
    hasTimeOverlap,
    parseAttendanceEntry,
    resolveEntryTimes,
    selectRatesOnDate,
    type SalaryHistoryRow,
} from '../attendance-entry-rules';
import { resolveWorkDate } from '../shift-window';

const DAY_SHIFT = { startTime: '07:00', endTime: '15:00' };
const NIGHT_SHIFT = { startTime: '22:00', endTime: '06:00' };
const TODAY = '2026-12-24';
const VALID = {
    employeeId: 'emp-1',
    workDate: '2026-12-20',
    workShiftId: 'shift-1',
    clockIn: '07:00',
    clockOut: '15:00',
    reason: 'Lupa absen',
};

const at = (value: string) => new Date(`${value}:00+07:00`);
const times = (clockIn: string, clockOut: string) => ({
    workDate: '2026-12-20',
    clockIn,
    clockOut,
});

describe('parseAttendanceEntry', () => {
    it('memangkas spasi alasan', () => {
        expect(
            parseAttendanceEntry({ ...VALID, reason: '  Lupa absen  ' }),
        ).toEqual(VALID);
    });

    it.each([
        ['alasan kosong', { reason: '   ' }, /Alasan/],
        ['alasan terlalu pendek', { reason: 'ab' }, /Alasan/],
        ['alasan terlalu panjang', { reason: 'a'.repeat(201) }, /Alasan/],
        ['jam 24:00', { clockIn: '24:00' }, /Jam masuk/],
        ['jam tanpa menit', { clockOut: '15' }, /Jam pulang/],
        ['tanggal bukan kalender', { workDate: '2026-02-30' }, /Tanggal/],
        ['karyawan kosong', { employeeId: '' }, /karyawan/i],
        ['shift kosong', { workShiftId: '' }, /shift/i],
    ])('menolak %s', (_label, override, message) => {
        expect(() => parseAttendanceEntry({ ...VALID, ...override })).toThrow(
            message,
        );
    });

    it('menerima alasan tepat 200 karakter', () => {
        const reason = 'a'.repeat(200);

        expect(parseAttendanceEntry({ ...VALID, reason }).reason).toBe(reason);
    });

    it.each([null, undefined, 'teks', 12])('menolak payload %s', (input) => {
        expect(() => parseAttendanceEntry(input)).toThrow();
    });
});

describe('assertEntryDate', () => {
    it.each(['2026-12-24', '2026-11-23'])('menerima %s', (workDate) => {
        expect(() => assertEntryDate(workDate, TODAY)).not.toThrow();
    });

    it('menolak tanggal di masa depan', () => {
        expect(() => assertEntryDate('2026-12-25', TODAY)).toThrow(
            /belum tiba/,
        );
    });

    it('menolak hari ke-32 ke belakang', () => {
        expect(() => assertEntryDate('2026-11-22', TODAY)).toThrow(/31 hari/);
    });
});

describe('resolveEntryTimes', () => {
    it('shift siang berada di tanggal kerja', () => {
        expect(resolveEntryTimes(times('07:00', '15:00'), DAY_SHIFT)).toEqual({
            clockInAt: at('2026-12-20T07:00'),
            clockOutAt: at('2026-12-20T15:00'),
        });
    });

    it('shift malam pulang di hari berikutnya', () => {
        expect(
            resolveEntryTimes(times('22:00', '06:00'), NIGHT_SHIFT),
        ).toEqual({
            clockInAt: at('2026-12-20T22:00'),
            clockOutAt: at('2026-12-21T06:00'),
        });
    });

    it('shift malam dengan masuk lewat tengah malam', () => {
        expect(
            resolveEntryTimes(times('01:00', '06:00'), NIGHT_SHIFT),
        ).toEqual({
            clockInAt: at('2026-12-21T01:00'),
            clockOutAt: at('2026-12-21T06:00'),
        });
    });

    const MIDNIGHT_SHIFT = { startTime: '00:00', endTime: '08:00' };

    it('shift mulai 00:00: datang sebelum tengah malam ada di hari sebelumnya', () => {
        expect(
            resolveEntryTimes(times('23:30', '08:00'), MIDNIGHT_SHIFT),
        ).toEqual({
            clockInAt: at('2026-12-19T23:30'),
            clockOutAt: at('2026-12-20T08:00'),
        });
    });

    it.each([
        [DAY_SHIFT, '07:00'],
        [DAY_SHIFT, '23:30'],
        [NIGHT_SHIFT, '22:00'],
        [NIGHT_SHIFT, '21:00'],
        [NIGHT_SHIFT, '01:00'],
        [{ startTime: '16:00', endTime: '00:00' }, '23:50'],
        [MIDNIGHT_SHIFT, '00:05'],
        [MIDNIGHT_SHIFT, '22:00'],
        [MIDNIGHT_SHIFT, '21:59'],
        [MIDNIGHT_SHIFT, '23:30'],
        [{ startTime: '01:00', endTime: '09:00' }, '23:00'],
        [{ startTime: '01:00', endTime: '09:00' }, '22:59'],
        [{ startTime: '02:00', endTime: '10:00' }, '23:59'],
    ])('bolak-balik dengan resolveWorkDate: %j masuk %s', (shift, clockIn) => {
        const { clockInAt } = resolveEntryTimes(times(clockIn, '12:34'), shift);

        const workDate = resolveWorkDate(
            clockInAt,
            shift.startTime,
            shift.endTime,
        );

        expect(workDate.toISOString().slice(0, 10)).toBe('2026-12-20');
    });

    it('menolak jam masuk sama dengan jam pulang', () => {
        expect(() =>
            resolveEntryTimes(times('07:00', '07:00'), DAY_SHIFT),
        ).toThrow(/tidak boleh sama/);
    });
});

describe('assertNotInFuture', () => {
    const now = at('2026-12-24T10:00');

    it('menerima jam pulang tepat sekarang', () => {
        expect(() => assertNotInFuture(now, now)).not.toThrow();
    });

    it('menolak jam pulang yang belum tiba', () => {
        expect(() =>
            assertNotInFuture(at('2026-12-24T10:01'), now),
        ).toThrow(/belum lewat/);
    });
});

describe('findSameDayConflict', () => {
    const record = {
        workShiftId: 'shift-2',
        status: 'PRESENT' as const,
        clockInAt: at('2026-12-20T16:00'),
        clockOutAt: at('2026-12-20T18:00'),
    };

    it('mengizinkan shift lain yang sudah selesai', () => {
        expect(findSameDayConflict([record], 'shift-1')).toBeNull();
    });

    it.each([
        ['cuti', { status: 'ON_LEAVE' as const }, /cuti/i],
        ['tidak hadir', { status: 'ABSENT' as const }, /tidak hadir/],
        ['sesi terbuka', { clockOutAt: null }, /Koreksi Jam/],
        ['shift yang sama', { workShiftId: 'shift-1' }, /sudah ada/],
    ])('menolak %s', (_label, override, message) => {
        expect(
            findSameDayConflict([{ ...record, ...override }], 'shift-1'),
        ).toMatch(message);
    });
});

describe('hasTimeOverlap', () => {
    const range = {
        clockInAt: at('2026-12-20T07:00'),
        clockOutAt: at('2026-12-20T15:00'),
    };
    const other = (clockIn: string, clockOut: string | null) => ({
        status: 'PRESENT' as const,
        clockInAt: at(clockIn),
        clockOutAt: clockOut ? at(clockOut) : null,
    });

    it.each([
        ['beririsan di awal', '2026-12-20T06:00', '2026-12-20T08:00', true],
        ['beririsan di akhir', '2026-12-20T14:00', '2026-12-20T16:00', true],
        ['di dalam rentang', '2026-12-20T09:00', '2026-12-20T10:00', true],
        ['bersentuhan sebelum', '2026-12-20T05:00', '2026-12-20T07:00', false],
        ['bersentuhan sesudah', '2026-12-20T15:00', '2026-12-20T17:00', false],
    ])('%s', (_label, clockIn, clockOut, expected) => {
        expect(hasTimeOverlap(range, [other(clockIn, clockOut)])).toBe(
            expected,
        );
    });

    it.each([
        ['di dalam rentang baru', '2026-12-20T09:00', true],
        ['tepat di jam masuk baru', '2026-12-20T07:00', true],
        ['sebelum rentang baru', '2026-12-19T22:00', false],
        ['tepat di jam pulang baru', '2026-12-20T15:00', false],
    ])('sesi terbuka %s', (_label, clockIn, expected) => {
        expect(hasTimeOverlap(range, [other(clockIn, null)])).toBe(expected);
    });

    it('mengabaikan record yang bukan hadir', () => {
        const absent = {
            ...other('2026-12-20T09:00', '2026-12-20T10:00'),
            status: 'ABSENT' as const,
        };

        expect(hasTimeOverlap(range, [absent])).toBe(false);
    });
});

describe('selectRatesOnDate', () => {
    const current = {
        payType: 'DAILY',
        dailyRate: 150000,
        overtimeHourlyRate: 30000,
        standardDayHours: 8,
    };
    const row = (
        changedAt: Date,
        override: Partial<SalaryHistoryRow> = {},
    ): SalaryHistoryRow => ({
        changedAt,
        payType: 'DAILY',
        dailyRate: 120000,
        overtimeHourlyRate: null,
        standardDayHours: 8,
        changes: { dailyRate: { from: '100000', to: '120000' } },
        ...override,
    });
    const select = (history: SalaryHistoryRow[]) =>
        selectRatesOnDate(history, current, '2026-12-20');

    it('memakai baris terakhir sebelum akhir hari WIB', () => {
        const history = [
            row(at('2026-12-20T23:59'), { dailyRate: 130000 }),
            row(at('2026-12-01T08:00')),
        ];

        expect(select(history)).toEqual({
            dailyRate: 130000,
            overtimeHourlyRate: 24375,
            standardDayHours: 8,
        });
    });

    it('hanya ada riwayat sesudahnya: memakai nilai from baris paling awal', () => {
        const history = [
            row(at('2026-12-23T08:00'), {
                changes: { dailyRate: { from: '120000', to: '140000' } },
            }),
            row(at('2026-12-21T00:00'), { overtimeHourlyRate: 20000 }),
        ];

        expect(select(history)).toEqual({
            dailyRate: 100000,
            overtimeHourlyRate: 20000,
            standardDayHours: 8,
        });
    });

    it('nilai from null pada tarif lembur memakai tarif bawaan', () => {
        const history = [
            row(at('2026-12-22T08:00'), {
                overtimeHourlyRate: 25000,
                changes: { overtimeHourlyRate: { from: null, to: '25000' } },
            }),
        ];

        expect(select(history).overtimeHourlyRate).toBe(22500);
    });

    it('riwayat kosong memakai tarif karyawan sekarang', () => {
        expect(select([])).toEqual({
            dailyRate: 150000,
            overtimeHourlyRate: 30000,
            standardDayHours: 8,
        });
    });

    it('borongan bertarif nol', () => {
        const history = [row(at('2026-12-01T08:00'), { payType: 'PIECE' })];

        expect(select(history)).toEqual({
            dailyRate: 0,
            overtimeHourlyRate: 0,
            standardDayHours: 8,
        });
    });
});
