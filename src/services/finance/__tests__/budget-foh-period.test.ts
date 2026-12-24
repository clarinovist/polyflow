import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        budget: { findMany: vi.fn() },
        journalLine: { findMany: vi.fn() },
        productionOrder: { findMany: vi.fn() },
    },
}));
vi.mock('@/services/accounting/accounting-service', () => ({
    AccountingService: { getAccountBalance: vi.fn().mockResolvedValue(10) },
}));

import { prisma } from '@/lib/core/prisma';
import { AccountingService } from '@/services/accounting/accounting-service';
import { nonClosingJournalFilter } from '@/services/accounting/closing-reference-filter';
import { BudgetService } from '../budget-service';
import { FOHAllocationService } from '../foh-service';

const JUNE_WIB = {
    gte: new Date('2026-05-31T17:00:00.000Z'),
    lte: new Date('2026-06-30T16:59:59.999Z'),
};

describe('periode anggaran dan FOH', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('laporan varians anggaran meminta saldo tanpa jurnal penutup', async () => {
        vi.mocked(prisma.budget.findMany).mockResolvedValue([
            { accountId: 'acc-1', amount: 100, account: { code: '6', name: 'Biaya' } },
        ] as never);

        await BudgetService.getVarianceReport(2026, 6);

        expect(AccountingService.getAccountBalance).toHaveBeenCalledWith(
            'acc-1',
            expect.any(Date),
            expect.any(Date),
            { excludeClosing: true },
        );
    });

    it('alokasi FOH memakai batas bulan WIB dan mengecualikan jurnal penutup', async () => {
        vi.mocked(prisma.journalLine.findMany).mockResolvedValue([]);
        vi.mocked(prisma.productionOrder.findMany).mockResolvedValue([]);

        await FOHAllocationService.calculateAllocation(2026, 6, 'acc-oh');

        expect(prisma.journalLine.findMany).toHaveBeenCalledWith({
            where: {
                accountId: 'acc-oh',
                journalEntry: {
                    status: 'POSTED',
                    entryDate: JUNE_WIB,
                    ...nonClosingJournalFilter(),
                },
            },
        });
        expect(prisma.productionOrder.findMany).toHaveBeenCalledWith({
            where: { status: 'COMPLETED', actualEndDate: JUNE_WIB },
        });
    });
});
