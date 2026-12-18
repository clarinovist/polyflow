import { describe, expect, it } from 'vitest';
import type { ShiftRosterEmployee } from '@/services/hrd/shift-roster-service';
import { countHiddenSelected } from '../shift-roster-state';

const employee = (id: string): ShiftRosterEmployee => ({
    id,
    code: id.toUpperCase(),
    name: id,
    rosterShiftId: null,
    currentShiftName: null,
    currentShiftPeriod: null,
    hasInactiveShift: false,
    hasOtherPeriodSchedule: false,
});

describe('countHiddenSelected', () => {
    it('counts ticked ids that are not in the visible list', () => {
        const visible = [employee('a'), employee('b')];

        expect(countHiddenSelected(new Set(['a', 'x', 'y']), visible)).toBe(2);
    });

    it('is zero when everything ticked is visible or nothing is ticked', () => {
        const visible = [employee('a')];

        expect(countHiddenSelected(new Set(['a']), visible)).toBe(0);
        expect(countHiddenSelected(new Set(), visible)).toBe(0);
    });

    it('does not change the selection it is given', () => {
        const selected = new Set(['x']);

        countHiddenSelected(selected, []);

        expect([...selected]).toEqual(['x']);
    });
});
