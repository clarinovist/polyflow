import { describe, expect, it } from 'vitest';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    parseOvertimeInput,
    shiftDate,
    validateOvertimeInput,
} from '../overtime-request-rules';

const TODAY = '2026-11-11';

describe('parseOvertimeInput', () => {
    it('keeps only the three known fields', () => {
        expect(
            parseOvertimeInput({
                workDate: TODAY,
                hours: 2,
                note: 'Kejar order',
                employeeId: 'someone-else',
            }),
        ).toEqual({ workDate: TODAY, hours: 2, note: 'Kejar order' });
    });

    it.each([null, 'x', { workDate: TODAY, hours: '2' }, { workDate: 1, hours: 2 }])(
        'rejects a malformed payload %#',
        (raw) => {
            expect(() => parseOvertimeInput(raw)).toThrow(BusinessRuleError);
        },
    );
});

describe('validateOvertimeInput', () => {
    it('accepts yesterday to seven days ahead from the kiosk', () => {
        const valid = validateOvertimeInput(
            { workDate: shiftDate(TODAY, -1), hours: 1.5, note: '  Bongkar  ' },
            'KIOSK',
            TODAY,
        );
        expect(valid).toEqual({
            workDate: new Date('2026-11-10T00:00:00.000Z'),
            hours: 1.5,
            reason: 'Bongkar',
        });
        expect(() =>
            validateOvertimeInput({ workDate: shiftDate(TODAY, 7), hours: 1 }, 'KIOSK', TODAY),
        ).not.toThrow();
    });

    it('rejects kiosk dates outside the window', () => {
        expect(() =>
            validateOvertimeInput({ workDate: shiftDate(TODAY, -2), hours: 1 }, 'KIOSK', TODAY),
        ).toThrow('mulai dari kemarin');
        expect(() =>
            validateOvertimeInput({ workDate: shiftDate(TODAY, 8), hours: 1 }, 'SELF_SERVICE', TODAY),
        ).toThrow('7 hari ke depan');
    });

    it('lets HRD record up to 31 days back but no further', () => {
        expect(() =>
            validateOvertimeInput({ workDate: shiftDate(TODAY, -31), hours: 1 }, 'HRD', TODAY),
        ).not.toThrow();
        expect(() =>
            validateOvertimeInput({ workDate: shiftDate(TODAY, -32), hours: 1 }, 'HRD', TODAY),
        ).toThrow('31 hari');
    });

    it.each([0, 0.25, 12.5, Number.NaN, 1.3])('rejects %s hours', (hours) => {
        expect(() =>
            validateOvertimeInput({ workDate: TODAY, hours }, 'HRD', TODAY),
        ).toThrow('kelipatan setengah jam');
    });

    it('rejects an impossible date and an over-long note', () => {
        expect(() =>
            validateOvertimeInput({ workDate: '2026-02-30', hours: 1 }, 'HRD', TODAY),
        ).toThrow('Tanggal lembur tidak valid');
        expect(() =>
            validateOvertimeInput({ workDate: TODAY, hours: 1, note: 'x'.repeat(201) }, 'HRD', TODAY),
        ).toThrow('Keterangan maksimal');
    });

    it('stores an empty note as null', () => {
        expect(
            validateOvertimeInput({ workDate: TODAY, hours: 1, note: '   ' }, 'HRD', TODAY).reason,
        ).toBeNull();
    });
});
