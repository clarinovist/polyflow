import { describe, expect, it } from 'vitest';
import {
    businessMonthIndex,
    depreciationAsOf,
    depreciationForMonth,
} from '../depreciation-schedule';

// 2026-12-16 00:00 WIB = 2026-12-15T17:00Z
const dec16 = new Date('2026-12-15T17:00:00Z');

const almari = {
    purchaseDate: dec16,
    purchaseValue: 1_000_000,
    scrapValue: 0,
    usefulLifeMonths: 12,
};

describe('businessMonthIndex', () => {
    it('uses the WIB month, not the UTC month', () => {
        // 2026-11-30T18:00Z = 2026-12-01 01:00 WIB
        const lateNovUtc = new Date('2026-11-30T18:00:00Z');
        expect(businessMonthIndex(lateNovUtc)).toBe(2026 * 12 + 11);
    });
});

describe('depreciationForMonth', () => {
    it('charges the month of acquisition', () => {
        expect(depreciationForMonth(almari, 2026, 12)).toBe(83333.33);
    });

    it('charges nothing before the acquisition month', () => {
        expect(depreciationForMonth(almari, 2026, 11)).toBe(0);
    });

    it('charges nothing after the useful life ends', () => {
        expect(depreciationForMonth(almari, 2027, 12)).toBe(0);
        expect(depreciationForMonth(almari, 2030, 1)).toBe(0);
    });

    it('lets the last month absorb rounding so the total equals cost minus scrap', () => {
        let total = 0;
        for (let m = 0; m < 12; m++) {
            const year = 2026 + Math.floor((11 + m) / 12);
            const month = ((11 + m) % 12) + 1;
            total += depreciationForMonth(almari, year, month);
        }
        expect(Math.round(total * 100) / 100).toBe(1_000_000);
    });

    it('respects scrap value', () => {
        const asset = { ...almari, scrapValue: 400_000 };
        expect(depreciationForMonth(asset, 2026, 12)).toBe(50000);
    });

    it('charges nothing when the useful life is zero or value is fully scrap', () => {
        expect(depreciationForMonth({ ...almari, usefulLifeMonths: 0 }, 2026, 12)).toBe(0);
        expect(depreciationForMonth({ ...almari, scrapValue: 1_000_000 }, 2026, 12)).toBe(0);
    });
});

describe('depreciationAsOf', () => {
    it('reports months used, accumulated and book value at a date', () => {
        const snap = depreciationAsOf(almari, new Date('2027-02-10T03:00:00Z'));
        expect(snap).toEqual({
            depreciableAmount: 1_000_000,
            monthlyDepreciation: 83333.33,
            monthsUsed: 3,
            accumulatedDepreciation: 250000,
            bookValue: 750000,
            isFullyDepreciated: false,
        });
    });

    it('caps at the useful life and keeps scrap value as book value', () => {
        const asset = { ...almari, scrapValue: 100_000 };
        const snap = depreciationAsOf(asset, new Date('2029-01-01T03:00:00Z'));
        expect(snap.monthsUsed).toBe(12);
        expect(snap.accumulatedDepreciation).toBe(900000);
        expect(snap.bookValue).toBe(100000);
        expect(snap.isFullyDepreciated).toBe(true);
    });

    it('shows zero depreciation before the purchase date', () => {
        const snap = depreciationAsOf(almari, new Date('2026-10-01T03:00:00Z'));
        expect(snap.monthsUsed).toBe(0);
        expect(snap.accumulatedDepreciation).toBe(0);
        expect(snap.bookValue).toBe(1_000_000);
    });
});
