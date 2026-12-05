import { describe, expect, it } from 'vitest';
import { percentOf, roundTo, sumBy } from '../numbers';

describe('roundTo', () => {
    it('rounds half up at the requested digit', () => {
        expect(roundTo(1.25, 1)).toBe(1.3);
        expect(roundTo(2.5, 0)).toBe(3);
    });
});

describe('percentOf', () => {
    it('returns the share rounded to one decimal', () => {
        expect(percentOf(1, 3)).toBe(33.3);
        expect(percentOf(10, 100)).toBe(10);
    });

    it('returns null when the whole is zero', () => {
        expect(percentOf(0, 0)).toBeNull();
        expect(percentOf(5, 0)).toBeNull();
    });
});

describe('sumBy', () => {
    it('sums the selected value and is zero for an empty list', () => {
        expect(sumBy([{ q: 2 }, { q: 3 }], (item) => item.q)).toBe(5);
        expect(sumBy([], () => 1)).toBe(0);
    });
});
