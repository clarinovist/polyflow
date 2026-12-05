import { describe, expect, it } from 'vitest';
import { countPresentByDate } from '../present-count';

describe('countPresentByDate', () => {
    it('counts distinct employees per work date', () => {
        const day1 = new Date('2026-12-01T00:00:00.000Z');
        const day2 = new Date('2026-12-02T00:00:00.000Z');

        expect(
            countPresentByDate([
                { workDate: day1, employeeId: 'e1' },
                { workDate: day1, employeeId: 'e1' },
                { workDate: day1, employeeId: 'e2' },
                { workDate: day2, employeeId: 'e1' },
            ]),
        ).toEqual({ '2026-12-01': 2, '2026-12-02': 1 });
    });

    it('returns an empty map when nobody was present', () => {
        expect(countPresentByDate([])).toEqual({});
    });
});
