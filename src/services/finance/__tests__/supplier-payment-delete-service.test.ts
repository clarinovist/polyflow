import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('@/services/accounting/periods-service', () => ({
    isPeriodOpen: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

import { deleteSupplierPaymentInTransaction } from '../supplier-payment-delete-service';

const makeTx = (over: {
    paidAmount?: number;
    lines?: unknown[];
    journals?: unknown[];
} = {}) => {
    const payment = {
        id: 'pay-1',
        amount: new Prisma.Decimal('0.20'),
        barterSettlementId: null,
        invoiceId: null,
        purchaseInvoiceId: 'pinv-1',
        purchaseInvoice: {
            id: 'pinv-1',
            paidAmount: new Prisma.Decimal(over.paidAmount ?? 0.3),
            totalAmount: new Prisma.Decimal(1),
            dueDate: null,
        },
    };
    return {
        $queryRaw: vi.fn().mockResolvedValue([]),
        payment: {
            findUnique: vi.fn().mockResolvedValue(payment),
            delete: vi.fn(),
        },
        journalEntry: {
            findMany: vi.fn().mockResolvedValue(
                over.journals ?? [
                    {
                        entryNumber: 'JE-1',
                        entryDate: new Date('2026-09-18'),
                        lines: over.lines ?? [
                            { reconciledAt: null, bankReconciliationItems: [] },
                        ],
                    },
                ],
            ),
            deleteMany: vi.fn(),
        },
        journalLine: { deleteMany: vi.fn() },
        purchaseInvoice: { update: vi.fn() },
        salesRemittanceItem: { updateMany: vi.fn() },
        purchaseRemittanceItem: { updateMany: vi.fn() },
    };
};
const run = (tx: ReturnType<typeof makeTx>) =>
    deleteSupplierPaymentInTransaction(tx as never, 'pay-1', 'user-1');

describe('deleteSupplierPaymentInTransaction', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('mengunci invoice lalu payment sebelum menghapus, dengan saldo desimal tepat', async () => {
        const tx = makeTx();

        await run(tx);

        const locked = tx.$queryRaw.mock.calls.map(([sql]) => sql.join('?'));
        expect(locked[0]).toContain('"PurchaseInvoice"');
        expect(locked[1]).toContain('"Payment"');
        expect(locked.every((sql) => sql.includes('FOR UPDATE'))).toBe(true);
        expect(tx.purchaseInvoice.update).toHaveBeenCalledWith({
            where: { id: 'pinv-1' },
            data: { paidAmount: new Prisma.Decimal('0.1'), status: 'PARTIAL' },
        });
        expect(tx.payment.delete).toHaveBeenCalledWith({ where: { id: 'pay-1' } });
    });

    it.each([
        ['sudah direkonsiliasi', { reconciledAt: new Date(), bankReconciliationItems: [] }],
        ['terpasang di item rekonsiliasi', { reconciledAt: null, bankReconciliationItems: [{ id: 'bri-1' }] }],
    ])('menolak bila baris jurnal %s', async (_label, line) => {
        const tx = makeTx({ lines: [line] });

        await expect(run(tx)).rejects.toThrow(/direkonsiliasi/);
        expect(tx.purchaseInvoice.update).not.toHaveBeenCalled();
        expect(tx.payment.delete).not.toHaveBeenCalled();
    });

    it('menolak bila saldo pembayaran menjadi negatif', async () => {
        const tx = makeTx({ paidAmount: 0.1 });

        await expect(run(tx)).rejects.toThrow(/Saldo pembayaran/);
        expect(tx.payment.delete).not.toHaveBeenCalled();
    });

    it('tetap menghapus pembayaran yang jurnalnya hilang', async () => {
        const tx = makeTx({ journals: [] });

        await run(tx);

        expect(tx.payment.delete).toHaveBeenCalled();
    });
});
