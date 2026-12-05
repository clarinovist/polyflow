import { describe, expect, it } from 'vitest';
import { listDates, resolveRangeBounds, wibWeekStart } from '../date-range';

describe('listDates', () => {
    it('returns every date of an inclusive range', () => {
        expect(listDates('2026-11-28', '2026-12-01')).toEqual([
            '2026-11-28',
            '2026-11-29',
            '2026-11-30',
            '2026-12-01',
        ]);
    });

    it('returns a single date when from equals to', () => {
        expect(listDates('2026-12-04', '2026-12-04')).toEqual(['2026-12-04']);
    });

    it('returns an empty list when to is before from', () => {
        expect(listDates('2026-12-04', '2026-12-01')).toEqual([]);
    });

    it('crosses a year boundary without skipping a day', () => {
        expect(listDates('2026-12-31', '2027-01-01')).toEqual([
            '2026-12-31',
            '2027-01-01',
        ]);
    });
});

describe('wibWeekStart', () => {
    it('returns the Monday of the week for a Saturday', () => {
        expect(wibWeekStart('2026-12-05')).toBe('2026-11-30');
    });

    it('returns the same day when the date is a Monday', () => {
        expect(wibWeekStart('2026-11-30')).toBe('2026-11-30');
    });

    it('returns the previous Monday for a Sunday', () => {
        expect(wibWeekStart('2026-12-06')).toBe('2026-11-30');
    });
});

describe('resolveRangeBounds', () => {
    it('uses WIB midnight for the first day and WIB end of day for the last', () => {
        expect(resolveRangeBounds('2026-11-28', '2026-12-04')).toEqual({
            from: '2026-11-28',
            to: '2026-12-04',
            start: new Date('2026-11-27T17:00:00.000Z'),
            end: new Date('2026-12-04T16:59:59.999Z'),
        });
    });
});
