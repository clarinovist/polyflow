import { describe, expect, it } from 'vitest';
import {
    compareProcessThenUnit,
    processRank,
    processUnitKey,
} from '../process-unit';

describe('processUnitKey', () => {
    it('joins process and unit', () => {
        expect(processUnitKey('EXTRUSION', 'KG')).toBe('EXTRUSION|KG');
    });
});

describe('processRank', () => {
    it('follows MIXING, EXTRUSION, PACKING, OTHER', () => {
        expect(processRank('MIXING')).toBe(0);
        expect(processRank('OTHER')).toBe(3);
    });
});

describe('compareProcessThenUnit', () => {
    it('orders by process rank, then unit label', () => {
        const sorted = [
            { process: 'OTHER' as const, unit: 'KG' },
            { process: 'MIXING' as const, unit: 'KG' },
            { process: 'MIXING' as const, unit: 'BAL' },
        ].sort(compareProcessThenUnit);

        expect(sorted).toEqual([
            { process: 'MIXING', unit: 'BAL' },
            { process: 'MIXING', unit: 'KG' },
            { process: 'OTHER', unit: 'KG' },
        ]);
    });
});
