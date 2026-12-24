import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/auth/finance-access', () => ({
    requireFinanceAccess: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        budget: { findMany: vi.fn() },
        journalLine: { findMany: vi.fn() },
    },
}));

import { prisma } from '@/lib/core/prisma';
import { nonClosingJournalFilter } from '@/services/accounting/closing-reference-filter';
import { getBudgetVsActuals } from '../budgeting-actions';

describe('getBudgetVsActuals', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('memakai batas bulan WIB dan mengecualikan jurnal penutup', async () => {
        vi.mocked(prisma.budget.findMany).mockResolvedValue([
            {
                id: 'b-1',
                accountId: 'acc-1',
                amount: new Prisma.Decimal(100),
                account: { code: '6', name: 'Biaya', category: 'OPERATING_EXPENSE' },
            },
        ] as never);
        vi.mocked(prisma.journalLine.findMany).mockResolvedValue([]);

        await getBudgetVsActuals(2026, 6);

        expect(prisma.journalLine.findMany).toHaveBeenCalledWith({
            where: {
                accountId: 'acc-1',
                journalEntry: {
                    status: 'POSTED',
                    entryDate: {
                        gte: new Date('2026-05-31T17:00:00.000Z'),
                        lte: new Date('2026-06-30T16:59:59.999Z'),
                    },
                    ...nonClosingJournalFilter(),
                },
            },
        });
    });
});
