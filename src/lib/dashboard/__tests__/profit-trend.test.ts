import { describe, expect, it } from 'vitest';
import {
    buildProfitTrendData,
    formatMarginPercent,
    grossMarginPercent,
} from '../profit-trend';

const months = ['2026-06', '2026-07', '2026-08', '2026-09'];
const revenue = months.map((month, i) => ({ month, revenue: (i + 1) * 100 }));
const gross = months.map((month, i) => ({ month, grossProfit: (i + 1) * 25 }));

describe('grossMarginPercent', () => {
    it('divides gross profit by revenue', () => {
        expect(grossMarginPercent(200, 50)).toBe(25);
        expect(grossMarginPercent(100, -10)).toBe(-10);
    });

    it('returns null when there is no revenue to divide by', () => {
        expect(grossMarginPercent(0, 50)).toBeNull();
        expect(grossMarginPercent(-5, 50)).toBeNull();
    });
});

describe('buildProfitTrendData', () => {
    it('joins aligned months and adds gross margin', () => {
        const result = buildProfitTrendData(revenue, gross);
        expect(result).toHaveLength(4);
        expect(result?.[1]).toEqual({
            month: '2026-07',
            revenue: 200,
            grossProfit: 50,
            grossMargin: 25,
        });
    });

    it('leaves margin empty for a month without revenue', () => {
        const zeroRevenue = revenue.map((p, i) => (i === 0 ? { ...p, revenue: 0 } : p));
        expect(buildProfitTrendData(zeroRevenue, gross)?.[0]?.grossMargin).toBeNull();
    });

    it('follows the completed gross-profit months and drops the running month', () => {
        const withRunningMonth = [...revenue, { month: '2026-10', revenue: 10 }];
        const result = buildProfitTrendData(withRunningMonth, gross);
        expect(result?.map((p) => p.month)).toEqual(months);
    });

    it('refuses fewer than four points or a month without revenue', () => {
        expect(buildProfitTrendData(revenue, gross.slice(0, 3))).toBeNull();
        const shifted = gross.map((p, i) => (i === 2 ? { ...p, month: '2026-12' } : p));
        expect(buildProfitTrendData(revenue, shifted)).toBeNull();
    });
});

describe('formatMarginPercent', () => {
    it('formats with Indonesian decimal comma and at most one decimal', () => {
        expect(formatMarginPercent(25)).toBe('25%');
        expect(formatMarginPercent(12.345)).toBe('12,3%');
        expect(formatMarginPercent(-4.5)).toBe('-4,5%');
    });

    it('shows a dash for missing margin', () => {
        expect(formatMarginPercent(null)).toBe('-');
        expect(formatMarginPercent(undefined)).toBe('-');
    });
});
