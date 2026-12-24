import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: unknown) => fn,
}));
vi.mock('@/lib/auth/finance-access', () => ({
    requireFinanceMutation: vi.fn().mockResolvedValue({ user: { id: 'fin-1' } }),
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/accounting/periods-service', () => ({
    isPeriodOpen: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/services/finance/auto-journal-service', () => ({
    AutoJournalService: { handlePurchasePayment: vi.fn() },
}));
vi.mock('@/services/purchasing/purchase-service', () => ({
    PurchaseService: {
        recordPayment: vi.fn().mockResolvedValue({ paymentId: 'pay-9' }),
    },
}));
vi.mock('@/services/settings/app-settings-service', () => ({
    getPaymentBanksSetting: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/core/prisma', () => ({
    getTenantDbFromContext: () => undefined,
    prisma: {
        payment: { findMany: vi.fn().mockResolvedValue([]) },
        journalEntry: { findMany: vi.fn().mockResolvedValue([]) },
    },
}));

import { recordSupplierPayment } from '../payment-mutation-actions';

describe('recordSupplierPayment', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('mengembalikan paymentId pembayaran yang baru dicatat', async () => {
        const res = await recordSupplierPayment({
            invoiceId: 'pinv-1',
            amount: 100,
            paymentDate: new Date('2026-09-18'),
            method: 'Cash',
        });

        expect(res).toMatchObject({
            success: true,
            data: { message: 'Payment recorded successfully', paymentId: 'pay-9' },
        });
    });
});
