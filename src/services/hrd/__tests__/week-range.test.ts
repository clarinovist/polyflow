import { describe, expect, it } from 'vitest';
import {
    endOfWeek,
    isLastWeekOfMonth,
    parseIsoDateParam,
    resolveDateInWeek,
    startOfWeek,
} from '../week-range';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');

describe('startOfWeek / endOfWeek', () => {
    it.each([
        ['2026-12-14', '2026-12-14'], // Senin
        ['2026-12-16', '2026-12-14'], // Rabu
        ['2026-12-20', '2026-12-14'], // Minggu
    ])('defaults to the Monday–Sunday week (%s)', (date, monday) => {
        expect(startOfWeek(utc(date)).toISOString()).toBe(
            monday + 'T00:00:00.000Z',
        );
        expect(endOfWeek(utc(date)).toISOString()).toBe(
            '2026-12-20T23:59:59.999Z',
        );
    });

    it('ignores the time of day', () => {
        expect(
            startOfWeek(new Date('2026-12-15T23:30:00.000Z')).toISOString(),
        ).toBe('2026-12-14T00:00:00.000Z');
    });

    it.each([
        ['2026-12-11', '2026-12-11', '2026-12-17'], // Jumat = hari awal
        ['2026-12-15', '2026-12-11', '2026-12-17'], // Selasa
        ['2026-12-17', '2026-12-11', '2026-12-17'], // Kamis = hari akhir
        ['2026-12-18', '2026-12-18', '2026-12-24'], // Jumat berikutnya
    ])('supports a Friday start (%s)', (date, start, end) => {
        expect(startOfWeek(utc(date), 5).toISOString()).toBe(
            start + 'T00:00:00.000Z',
        );
        expect(endOfWeek(utc(date), 5).toISOString()).toBe(
            end + 'T23:59:59.999Z',
        );
    });

    it.each([9, -1, 1.5, Number.NaN])(
        'falls back to Monday for an invalid start day (%s)',
        (weekStartDay) => {
            expect(startOfWeek(utc('2026-12-16'), weekStartDay).toISOString()).toBe(
                '2026-12-14T00:00:00.000Z',
            );
        },
    );

    it('does not mutate the date it is given', () => {
        const date = utc('2026-12-16');
        startOfWeek(date, 5);
        endOfWeek(date, 5);
        expect(date.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    });
});

describe('isLastWeekOfMonth with a custom week', () => {
    it('finds the month end inside a Friday–Thursday week', () => {
        // 31 Jul 2026 = Jumat
        const date = utc('2026-07-31');
        expect(isLastWeekOfMonth(startOfWeek(date, 5), endOfWeek(date, 5))).toBe(
            true,
        );
        const before = utc('2026-07-30');
        expect(
            isLastWeekOfMonth(startOfWeek(before, 5), endOfWeek(before, 5)),
        ).toBe(false);
    });
});

describe('resolveDateInWeek', () => {
    const today = '2026-12-15';

    it('keeps a valid date string or Date', () => {
        expect(resolveDateInWeek('2026-11-30', today).toISOString()).toBe(
            '2026-11-30T00:00:00.000Z',
        );
        expect(
            resolveDateInWeek(utc('2026-11-30'), today).toISOString(),
        ).toBe('2026-11-30T00:00:00.000Z');
    });

    it.each([undefined, null, '', 'garbage', new Date('nope')])(
        'falls back to today (WIB) for %s',
        (value) => {
            expect(resolveDateInWeek(value, today).toISOString()).toBe(
                '2026-12-15T00:00:00.000Z',
            );
        },
    );
});

describe('parseIsoDateParam', () => {
    it('keeps a well-formed date', () => {
        expect(parseIsoDateParam('2026-11-30')).toBe('2026-11-30');
    });

    it.each([
        undefined,
        null,
        '',
        'garbage',
        '2026-13-45',
        '30-11-2026',
        '2026-11-30T00:00:00.000Z',
        ['2026-11-30', '2026-12-01'],
        20261130,
    ])('ignores %j', (value) => {
        expect(parseIsoDateParam(value)).toBeUndefined();
    });
});
