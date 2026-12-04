import { describe, expect, it } from 'vitest';
import { formatQuantity, formatQuantityExact } from '../utils';

describe('formatQuantity display precision', () => {
    it('shows at most two decimals for normal quantities', () => {
        expect(formatQuantity(360.2648)).toBe('360,26');
        expect(formatQuantity(66.8508)).toBe('66,85');
        expect(formatQuantity(2.5)).toBe('2,5');
        expect(formatQuantity(1234.567)).toBe('1.234,57');
        expect(formatQuantity(-0.7)).toBe('-0,7');
        expect(formatQuantity(0.01)).toBe('0,01');
    });

    it('keeps full stored precision below 0,01 so small quantities never read as 0', () => {
        expect(formatQuantity(0.0035)).toBe('0,0035');
        expect(formatQuantity(-0.0001)).toBe('-0,0001');
        expect(formatQuantity(0.009)).toBe('0,009');
    });

    it('keeps whole numbers, zero and missing values readable', () => {
        expect(formatQuantity(26)).toBe('26');
        expect(formatQuantity(0)).toBe('0');
        expect(formatQuantity(null)).toBe('-');
        expect(formatQuantity(undefined)).toBe('-');
    });

    it('drops floating point noise before formatting', () => {
        expect(formatQuantity(66.85079999999999)).toBe('66,85');
        expect(formatQuantity(0.1 + 0.2)).toBe('0,3');
    });
});

describe('formatQuantityExact for printed documents', () => {
    it('keeps up to four decimals so printed qty × price reconciles', () => {
        expect(formatQuantityExact(66.8508)).toBe('66,8508');
        expect(formatQuantityExact(360.2648)).toBe('360,2648');
        expect(formatQuantityExact(2.5)).toBe('2,5');
        expect(formatQuantityExact(66.85079999999999)).toBe('66,8508');
        expect(formatQuantityExact(null)).toBe('-');
    });
});
