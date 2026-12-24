import { describe, it, expect } from 'vitest';
import {
    missedMonthsForAsset,
    summarizeMissedMonths,
    type CatchUpAsset,
    type DepreciationJournal,
} from '../missed-depreciation';

/** 24 Des 2026 12:00 WIB -> bulan berjalan = Desember 2026. */
const NOW = new Date('2026-12-24T05:00:00Z');

function makeAsset(patch: Partial<CatchUpAsset> = {}): CatchUpAsset {
    return {
        status: 'ACTIVE',
        purchaseDate: new Date('2026-01-10T05:00:00Z'),
        purchaseValue: 6_000_000,
        scrapValue: 0,
        usefulLifeMonths: 60,
        createdAt: new Date('2026-09-05T05:00:00Z'),
        lastDepreciationDate: null,
        ...patch,
    };
}

function makeJournal(
    patch: Partial<DepreciationJournal> = {},
): DepreciationJournal {
    return {
        status: 'POSTED',
        reference: 'FA-0001',
        entryDate: new Date('2026-09-15T05:00:00Z'),
        isReversed: false,
        ...patch,
    };
}

function keys(
    asset: CatchUpAsset,
    journals: DepreciationJournal[] = [],
    now: Date = NOW,
): string[] {
    return missedMonthsForAsset(asset, journals, now).map(
        (m) => `${m.year}-${String(m.month).padStart(2, '0')}`,
    );
}

describe('missedMonthsForAsset', () => {
    it('starts in May for an imported asset depreciated through April whose card was made in May', () => {
        const asset = makeAsset({
            createdAt: new Date('2026-05-02T05:00:00Z'),
            lastDepreciationDate: new Date('2026-04-30T05:00:00Z'),
        });
        expect(keys(asset)[0]).toBe('2026-05');
    });

    it('starts after the opening balance month when the card is older than it', () => {
        const asset = makeAsset({
            createdAt: new Date('2026-03-02T05:00:00Z'),
            lastDepreciationDate: new Date('2026-04-30T05:00:00Z'),
        });
        expect(keys(asset)[0]).toBe('2026-05');
    });

    it('never includes the running month and reports the scheduled amount', () => {
        const months = missedMonthsForAsset(makeAsset(), [], NOW);
        expect(months).toEqual([
            { year: 2026, month: 9, amount: 100_000 },
            { year: 2026, month: 10, amount: 100_000 },
            { year: 2026, month: 11, amount: 100_000 },
        ]);
    });

    it('ignores the opening balance boundary once the asset has a depreciation journal', () => {
        // Tombol bulan berjalan menimpa lastDepreciationDate dengan hari ini.
        const asset = makeAsset({ lastDepreciationDate: NOW });
        const journals = [makeJournal({ entryDate: NOW })];
        expect(keys(asset, journals)).toEqual([
            '2026-09',
            '2026-10',
            '2026-11',
        ]);
    });

    it('keeps the opening balance boundary after catch-up journals are booked', () => {
        const asset = makeAsset({
            createdAt: new Date('2026-04-02T05:00:00Z'),
            lastDepreciationDate: new Date('2026-04-30T05:00:00Z'),
        });
        const journals = [
            makeJournal({ reference: 'FA-0001 DEP-2026-05', entryDate: NOW }),
        ];
        expect(keys(asset, journals)[0]).toBe('2026-06');
    });

    it('starts when the card was created, not when an old asset was acquired', () => {
        const asset = makeAsset({
            purchaseDate: new Date('2022-03-10T05:00:00Z'),
            createdAt: new Date('2026-06-01T05:00:00Z'),
        });
        expect(keys(asset)[0]).toBe('2026-06');
    });

    it('starts at the acquisition month when it is after the card month', () => {
        const asset = makeAsset({
            purchaseDate: new Date('2026-10-10T05:00:00Z'),
        });
        expect(keys(asset)).toEqual(['2026-10', '2026-11']);
    });

    it('stops where the useful life ends in the middle of the range', () => {
        const asset = makeAsset({
            usefulLifeMonths: 8,
            createdAt: new Date('2026-06-01T05:00:00Z'),
        });
        expect(keys(asset)).toEqual(['2026-06', '2026-07', '2026-08']);
    });

    it('returns nothing for an asset that is not ACTIVE', () => {
        expect(keys(makeAsset({ status: 'DISPOSED' }))).toEqual([]);
    });

    it.each(['POSTED', 'DRAFT'])('treats a %s journal as covering its month', (status) => {
        expect(keys(makeAsset(), [makeJournal({ status })])).toEqual([
            '2026-10',
            '2026-11',
        ]);
    });

    it('lists the month again when its journal is voided', () => {
        const journals = [makeJournal({ status: 'VOIDED' })];
        expect(keys(makeAsset(), journals)).toContain('2026-09');
    });

    it('lists the month again when its journal is reversed', () => {
        const journals = [makeJournal({ isReversed: true })];
        expect(keys(makeAsset(), journals)).toContain('2026-09');
    });

    it('takes the month from the DEP marker rather than the entry date', () => {
        const journals = [
            makeJournal({
                reference: 'FA-0001 DEP-2026-09',
                entryDate: new Date('2026-11-20T05:00:00Z'),
            }),
        ];
        expect(keys(makeAsset(), journals)).toEqual(['2026-10', '2026-11']);
    });

    it('falls back to the WIB month of the entry date around midnight', () => {
        // 30 Sep 17:00 UTC = 1 Okt 00:00 WIB.
        const journals = [
            makeJournal({ entryDate: new Date('2026-09-30T17:00:00Z') }),
        ];
        expect(keys(makeAsset(), journals)).toEqual(['2026-09', '2026-11']);
    });

    it('reads the card creation month in WIB', () => {
        const asset = makeAsset({
            createdAt: new Date('2026-09-30T17:00:00Z'),
        });
        expect(keys(asset)).toEqual(['2026-10', '2026-11']);
    });

    it('switches the running month at WIB midnight', () => {
        const before = new Date('2026-11-30T16:59:00Z');
        const after = new Date('2026-11-30T17:00:00Z');
        expect(keys(makeAsset(), [], before)).toEqual(['2026-09', '2026-10']);
        expect(keys(makeAsset(), [], after)).toEqual([
            '2026-09',
            '2026-10',
            '2026-11',
        ]);
    });

    it('crosses the year boundary', () => {
        const asset = makeAsset({
            createdAt: new Date('2026-11-05T05:00:00Z'),
        });
        const now = new Date('2027-02-10T05:00:00Z');
        expect(keys(asset, [], now)).toEqual(['2026-11', '2026-12', '2027-01']);
    });
});

describe('summarizeMissedMonths', () => {
    it('adds up assets per month, oldest first', () => {
        const summary = summarizeMissedMonths([
            [{ year: 2027, month: 1, amount: 100.1 }],
            [
                { year: 2026, month: 12, amount: 50 },
                { year: 2027, month: 1, amount: 100.2 },
            ],
        ]);
        expect(summary).toEqual([
            { year: 2026, month: 12, assetCount: 1, total: 50 },
            { year: 2027, month: 1, assetCount: 2, total: 200.3 },
        ]);
    });
});
