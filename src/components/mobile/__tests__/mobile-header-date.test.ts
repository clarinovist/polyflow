import { describe, expect, it } from 'vitest';
import {
    buildMobileHeaderWho,
    formatMobileHeaderDate,
} from '../mobile-header-date';

describe('formatMobileHeaderDate', () => {
    it('formats the date as a short Indonesian day and month', () => {
        expect(formatMobileHeaderDate(new Date('2026-12-06T03:00:00Z'))).toBe(
            'Min, 6 Des',
        );
    });

    it('uses the Asia/Jakarta calendar day rather than the UTC day', () => {
        // 17:30 UTC on 5 Dec is 00:30 WIB on Sunday 6 Dec.
        expect(formatMobileHeaderDate(new Date('2026-12-05T17:30:00Z'))).toBe(
            'Min, 6 Des',
        );
    });
});

describe('buildMobileHeaderWho', () => {
    it('joins the role label and the date with a middle dot', () => {
        expect(
            buildMobileHeaderWho('Admin', new Date('2026-12-06T03:00:00Z')),
        ).toBe('Admin · Min, 6 Des');
    });
});
