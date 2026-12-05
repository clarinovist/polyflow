import { describe, expect, it } from 'vitest';
import {
    barPercent,
    formatCostPerUnit,
    formatCount,
    formatDays,
    formatDecimal,
    formatDurationMinutes,
    formatMonthLabel,
    processLabel,
    seriesTitle,
} from '../format';

describe('factory monitor format', () => {
    it('formats durations as minutes below an hour, otherwise hours', () => {
        expect(formatDurationMinutes(0)).toBe('0 menit');
        expect(formatDurationMinutes(45)).toBe('45 menit');
        expect(formatDurationMinutes(120)).toBe('2 jam');
        expect(formatDurationMinutes(125)).toBe('2 jam 5 menit');
    });

    it('formats counts, decimals and days, with a dash for missing values', () => {
        expect(formatCount(1234)).toBe('1.234');
        expect(formatDecimal(null)).toBe('—');
        expect(formatDecimal(12.345)).toBe('12,3');
        expect(formatDays(null)).toBe('—');
        expect(formatDays(3)).toBe('3 hari');
        expect(formatCostPerUnit(null)).toBe('—');
    });

    it('labels months, processes and series with their own unit', () => {
        expect(formatMonthLabel('2025-12')).toBe('Des 25');
        expect(processLabel('OTHER')).toBe('Proses lain');
        expect(seriesTitle('EXTRUSION', 'KG')).toBe('Extrusion · KG');
    });

    it('scales bars against the largest value and stays at zero without one', () => {
        expect(barPercent(1, 4)).toBe(25);
        expect(barPercent(3, 0)).toBe(0);
    });
});
