import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

interface FakeAsset {
    id: string;
    assetCode: string;
    name: string;
    status: string;
    purchaseDate: Date;
    purchaseValue: number;
    scrapValue: number;
    usefulLifeMonths: number;
    createdAt: Date;
    lastDepreciationDate: Date | null;
    depreciationAccountId: string;
    accumulatedDepreciationAccountId: string;
}

interface FakeJournal {
    id: string;
    status: string;
    reference: string | null;
    description: string;
    referenceType: string;
    referenceId: string;
    entryDate: Date;
    lines: Array<{ accountId: string; debit: number; credit: number }>;
}

const fake = vi.hoisted(() => {
    const state = {
        assets: [] as unknown[],
        journals: [] as unknown[],
        periods: [] as Array<{ year: number; month: number; status: string }>,
    };
    return {
        state,
        transaction: vi.fn(),
        queryRaw: vi.fn(),
        update: vi.fn(),
    };
});

vi.mock('@/lib/core/prisma', () => {
    type Where = Record<string, any>;
    const matches = (row: any, where: Where) =>
        Object.entries(where).every(([key, expected]) =>
            expected && typeof expected === 'object' && 'in' in expected
                ? expected.in.includes(row[key])
                : row[key] === expected,
        );
    const client = {
        fixedAsset: {
            findMany: vi.fn(async ({ where }: { where: Where }) =>
                (fake.state.assets as any[]).filter((a) => matches(a, where)),
            ),
            update: fake.update,
        },
        journalEntry: {
            findMany: vi.fn(async ({ where }: { where: Where }) =>
                (fake.state.journals as any[]).filter((j) => matches(j, where)),
            ),
        },
        fiscalPeriod: {
            findMany: vi.fn(async () => fake.state.periods),
        },
        $queryRaw: fake.queryRaw,
        $transaction: fake.transaction,
    };
    return { prisma: client };
});

vi.mock('@/services/accounting/journals-service', () => ({
    createJournalEntry: vi.fn(),
    postJournal: vi.fn(),
}));

vi.mock('@/services/accounting/periods-service', () => ({
    isPeriodOpen: vi.fn(),
}));

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { prisma } from '@/lib/core/prisma';
import {
    createJournalEntry,
    postJournal,
} from '@/services/accounting/journals-service';
import { isPeriodOpen } from '@/services/accounting/periods-service';
import { logActivity } from '@/lib/tools/audit';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    catchUpDepreciation,
    getMissedDepreciation,
} from '../depreciation-catch-up-service';

/** 24 Des 2026 12:00 WIB. */
const NOW = new Date('2026-12-24T05:00:00Z');

const assets = () => fake.state.assets as FakeAsset[];
const journals = () => fake.state.journals as FakeJournal[];

function makeAsset(id: string, patch: Partial<FakeAsset> = {}): FakeAsset {
    return {
        id,
        assetCode: id.toUpperCase(),
        name: `Aset ${id}`,
        status: 'ACTIVE',
        purchaseDate: new Date('2026-01-10T05:00:00Z'),
        purchaseValue: 6_000_000,
        scrapValue: 0,
        usefulLifeMonths: 60,
        createdAt: new Date('2026-09-05T05:00:00Z'),
        lastDepreciationDate: null,
        depreciationAccountId: 'acc-expense',
        accumulatedDepreciationAccountId: 'acc-accum',
        ...patch,
    };
}

function isOpenPeriod(date: Date): boolean {
    const [year, month] = toBusinessDateString(date).split('-').map(Number);
    return fake.state.periods.some(
        (p) => p.year === year && p.month === month && p.status === 'OPEN',
    );
}

const bookedReferences = () => journals().map((j) => j.reference);

beforeEach(() => {
    vi.clearAllMocks();
    fake.state.assets = [makeAsset('fa-1'), makeAsset('fa-2')];
    fake.state.journals = [];
    fake.state.periods = [
        { year: 2026, month: 9, status: 'CLOSED' },
        { year: 2026, month: 10, status: 'OPEN' },
        { year: 2026, month: 11, status: 'OPEN' },
        { year: 2026, month: 12, status: 'OPEN' },
    ];
    fake.queryRaw.mockResolvedValue([]);
    fake.transaction.mockImplementation(async (run: any) => {
        const snapshot = [...fake.state.journals];
        try {
            return await run(prisma);
        } catch (error) {
            fake.state.journals = snapshot;
            throw error;
        }
    });
    vi.mocked(isPeriodOpen).mockImplementation(async (date: Date) =>
        isOpenPeriod(date),
    );
    vi.mocked(createJournalEntry).mockImplementation(async (input: any) => {
        const journal = {
            ...input,
            id: `je-${journals().length + 1}`,
            status: 'DRAFT',
        };
        fake.state.journals = [...fake.state.journals, journal];
        return journal;
    });
    vi.mocked(postJournal).mockImplementation(async (id: string) => {
        fake.state.journals = journals().map((j) =>
            j.id === id ? { ...j, status: 'POSTED' } : j,
        );
        return {} as never;
    });
});

describe('getMissedDepreciation', () => {
    it('summarizes each missed month with its period status', async () => {
        const summary = await getMissedDepreciation(NOW);
        expect(summary).toEqual([
            { year: 2026, month: 9, assetCount: 2, total: 200_000, isPeriodOpen: false },
            { year: 2026, month: 10, assetCount: 2, total: 200_000, isPeriodOpen: true },
            { year: 2026, month: 11, assetCount: 2, total: 200_000, isPeriodOpen: true },
        ]);
    });

    it('treats a month without a fiscal period as closed', async () => {
        fake.state.periods = [];
        const summary = await getMissedDepreciation(NOW);
        expect(summary.map((m) => m.isPeriodOpen)).toEqual([false, false, false]);
    });

    it('lists a month again when its journal has a posted reversal', async () => {
        fake.state.assets = [makeAsset('fa-1')];
        fake.state.journals = [
            {
                id: 'je-dep',
                status: 'POSTED',
                reference: 'FA-1 DEP-2026-09',
                referenceType: 'MANUAL_ENTRY',
                referenceId: 'fa-1',
                entryDate: NOW,
            },
            {
                id: 'je-rev',
                status: 'POSTED',
                reference: 'JE - 2026 -00001',
                referenceType: 'MANUAL_ENTRY',
                referenceId: 'je-dep',
                entryDate: NOW,
            },
        ];
        const summary = await getMissedDepreciation(NOW);
        expect(summary.map((m) => m.month)).toEqual([9, 10, 11]);
    });

    it('returns an empty list without querying journals when there is no asset', async () => {
        fake.state.assets = [];
        expect(await getMissedDepreciation(NOW)).toEqual([]);
        expect(prisma.journalEntry.findMany).not.toHaveBeenCalled();
    });
});

describe('catchUpDepreciation', () => {
    const run = (month: number) =>
        catchUpDepreciation({ year: 2026, month }, 'user-1', NOW);

    it('books only from the chosen month, oldest first, one transaction each', async () => {
        const result = await run(10);

        expect(bookedReferences()).toEqual([
            'FA-1 DEP-2026-10',
            'FA-2 DEP-2026-10',
            'FA-1 DEP-2026-11',
            'FA-2 DEP-2026-11',
        ]);
        expect(result.journalCount).toBe(4);
        expect(result.total).toBe(400_000);
        expect(fake.transaction).toHaveBeenCalledTimes(2);
        expect(fake.transaction.mock.calls[0][1]).toEqual({
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
            timeout: 60_000,
            maxWait: 10_000,
        });
        expect(fake.update).not.toHaveBeenCalled();
    });

    it('locks the asset rows before writing', async () => {
        await run(11);

        const query = fake.queryRaw.mock.calls[0][0] as Prisma.Sql;
        expect(query.sql).toContain('FOR UPDATE');
        expect(query.sql).toContain('ORDER BY id');
        expect(query.values).toEqual(['fa-1', 'fa-2']);
        expect(fake.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(createJournalEntry).mock.invocationCallOrder[0],
        );
    });

    it('posts the scheduled amount to the same accounts as the monthly run, with audit', async () => {
        await run(11);

        expect(journals()[0]).toMatchObject({
            reference: 'FA-1 DEP-2026-11',
            referenceType: 'MANUAL_ENTRY',
            referenceId: 'fa-1',
            status: 'POSTED',
            createdById: 'user-1',
            lines: [
                { accountId: 'acc-expense', debit: 100_000, credit: 0 },
                { accountId: 'acc-accum', debit: 0, credit: 100_000 },
            ],
        });
        expect(journals()[0].description).toContain('Penyusutan susulan 2026-11');
        expect(postJournal).toHaveBeenCalledWith('je-1', 'user-1', prisma);
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-1',
                action: 'CATCH_UP_DEPRECIATION',
                entityType: 'FixedAsset',
                entityId: 'fa-1',
                tx: prisma,
            }),
        );
    });

    it('dates an open month on its last day and a closed month today', async () => {
        fake.state.assets = [makeAsset('fa-1')];
        await run(9);

        expect(journals().map((j) => toBusinessDateString(j.entryDate))).toEqual([
            '2026-12-24',
            '2026-10-31',
            '2026-11-30',
        ]);
    });

    it('creates no journal on a second call', async () => {
        await run(9);
        const firstCount = journals().length;

        await expect(run(9)).rejects.toThrow(/tidak ada dalam daftar/);

        expect(journals()).toHaveLength(firstCount);
    });

    it('rereads after the lock so a concurrent run books nothing twice', async () => {
        fake.state.assets = [makeAsset('fa-1')];
        fake.queryRaw.mockImplementationOnce(async () => {
            fake.state.journals = [
                {
                    id: 'je-other',
                    status: 'POSTED',
                    reference: 'FA-1 DEP-2026-11',
                    referenceType: 'MANUAL_ENTRY',
                    referenceId: 'fa-1',
                    entryDate: NOW,
                },
            ];
            return [];
        });

        const result = await run(11);

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(result.journalCount).toBe(0);
    });

    it('rejects a month that is not in the missed list', async () => {
        await expect(run(12)).rejects.toThrow(BusinessRuleError);
        await expect(run(8)).rejects.toThrow(/tidak ada dalam daftar/);
        expect(fake.transaction).not.toHaveBeenCalled();
    });

    it('keeps earlier months and says which one failed, and can be repeated', async () => {
        fake.state.assets = [makeAsset('fa-1')];
        vi.mocked(logActivity)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(
                new BusinessRuleError('Periode hari ini ditutup.'),
            );

        await expect(run(9)).rejects.toThrow(
            'Susulan berhenti di bulan 2026-10: Periode hari ini ditutup. ' +
                '1 bulan sebelumnya sudah tersimpan (2026-09). Aman diulang.',
        );
        expect(bookedReferences()).toEqual(['FA-1 DEP-2026-09']);

        await run(10);
        expect(bookedReferences()).toEqual([
            'FA-1 DEP-2026-09',
            'FA-1 DEP-2026-10',
            'FA-1 DEP-2026-11',
        ]);
    });

    it('does not leak an unknown error message', async () => {
        vi.mocked(createJournalEntry).mockRejectedValue(
            new Error('connect ECONNREFUSED 10.0.0.1'),
        );

        await expect(run(9)).rejects.toThrow(
            'Susulan berhenti di bulan 2026-09: Terjadi kesalahan yang tidak terduga. ' +
                'Belum ada bulan yang tersimpan. Aman diulang.',
        );
        expect(assets()).toHaveLength(2);
    });
});
