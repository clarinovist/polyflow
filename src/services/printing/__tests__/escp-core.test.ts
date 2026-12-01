import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatDate } from '../escp-core';

const ORIGINAL_TZ = process.env.TZ;

describe('escp-core formatDate', () => {
    beforeEach(() => {
        // Production containers run in UTC; keep the test independent of the
        // developer machine so a server-local formatter cannot pass by accident.
        process.env.TZ = 'UTC';
    });

    afterEach(() => {
        if (ORIGINAL_TZ === undefined) delete process.env.TZ;
        else process.env.TZ = ORIGINAL_TZ;
    });

    it('prints the WIB business day for a WIB-midnight instant stored as UTC', () => {
        // 4 Nov 2026 00:00 WIB = 3 Nov 2026 17:00 UTC. Server-local (UTC)
        // getters would print 03 Nov, one day early.
        expect(formatDate(new Date('2026-11-03T17:00:00.000Z'))).toBe(
            '04 Nov 2026',
        );
    });

    it('keeps a late-evening WIB instant on the same business day', () => {
        // 4 Nov 2026 23:30 WIB = 4 Nov 2026 16:30 UTC.
        expect(formatDate(new Date('2026-11-04T16:30:00.000Z'))).toBe(
            '04 Nov 2026',
        );
    });

    it('uses Indonesian month abbreviations', () => {
        expect(formatDate(new Date('2026-08-03T17:00:00.000Z'))).toBe(
            '04 Agt 2026',
        );
    });
});
