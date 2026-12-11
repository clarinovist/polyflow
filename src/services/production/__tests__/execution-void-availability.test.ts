import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { ProductionRuleViolationError } from '@/lib/errors/errors';
import { assertVoidOutputAvailable, summarizeConsumers } from '../execution-void-availability';

function makeTx() {
    return {
        $queryRaw: vi.fn(),
        stockMovement: { findMany: vi.fn().mockResolvedValue([]) },
        productVariant: { findUnique: vi.fn().mockResolvedValue({ name: 'Mixing HD Ungu Reguler' }) },
        location: { findUnique: vi.fn().mockResolvedValue({ name: 'Mixing Area' }) },
    };
}

const outputMove = {
    id: 'move-in',
    productVariantId: 'pv-mix',
    toLocationId: 'loc-mix',
    quantity: new Prisma.Decimal(500),
    createdAt: new Date('2026-12-11T01:08:29Z'),
};

function consumer(quantity: number, orderNumber: string | null, reference: string | null = null) {
    return {
        quantity: new Prisma.Decimal(quantity),
        reference,
        productionOrder: orderNumber ? { orderNumber } : null,
        salesOrder: null,
    };
}

describe('assertVoidOutputAvailable', () => {
    let tx: ReturnType<typeof makeTx>;

    beforeEach(() => {
        tx = makeTx();
    });

    it('passes without extra lookups when the full output is still in stock', async () => {
        tx.$queryRaw.mockResolvedValue([{ quantity: '533.6400' }]);

        await expect(assertVoidOutputAvailable(tx as never, outputMove)).resolves.toBeUndefined();

        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(tx.stockMovement.findMany).not.toHaveBeenCalled();
    });

    it('passes when the remaining stock exactly equals the output quantity', async () => {
        tx.$queryRaw.mockResolvedValue([{ quantity: '500.0000' }]);

        await expect(assertVoidOutputAvailable(tx as never, outputMove)).resolves.toBeUndefined();
    });

    it('skips the check for legacy movements without a destination location', async () => {
        await assertVoidOutputAvailable(tx as never, { ...outputMove, toLocationId: null });

        expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('names the downstream work order and remaining stock when the output was consumed', async () => {
        tx.$queryRaw.mockResolvedValue([{ quantity: '33.6400' }]);
        tx.stockMovement.findMany.mockResolvedValue([consumer(446.2, 'WO-261210-002'), consumer(545.3, 'WO-261210-002')]);

        const error = await assertVoidOutputAvailable(tx as never, outputMove).catch((e) => e);

        expect(error).toBeInstanceOf(ProductionRuleViolationError);
        expect(error.message).toBe(
            'Tidak bisa membatalkan hasil produksi ini. 500 Mixing HD Ungu Reguler dari eksekusi ini sudah dipakai oleh WO-261210-002 (991,5). ' +
                'Sisa di Mixing Area tinggal 33,64. Batalkan atau koreksi pemakaian tersebut terlebih dahulu, atau hubungi admin untuk koreksi stok.',
        );
        expect(error.details).toMatchObject({
            reason: 'VOID_OUTPUT_ALREADY_CONSUMED',
            required: '500',
            available: '33.64',
            consumers: ['WO-261210-002 (991,5)'],
        });
        expect(tx.stockMovement.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                productVariantId: 'pv-mix',
                fromLocationId: 'loc-mix',
                createdAt: { gte: outputMove.createdAt },
                reversalOfId: null,
            }),
        }));
    });

    it('treats a missing inventory row as zero stock and explains when no consumer is found', async () => {
        tx.$queryRaw.mockResolvedValue([]);

        await expect(assertVoidOutputAvailable(tx as never, outputMove)).rejects.toThrow(
            /sudah keluar dari lokasi tersebut\. Sisa di Mixing Area tinggal 0\./,
        );
    });
});

describe('summarizeConsumers', () => {
    it('groups by order and falls back to sales order or reference labels', () => {
        const result = summarizeConsumers([
            consumer(10, 'WO-1'),
            { ...consumer(5, null), salesOrder: { orderNumber: 'SO-9' } },
            consumer(2, null, 'TRF-7'),
            consumer(1, null),
            consumer(4, 'WO-1'),
        ]);

        expect(result).toEqual(['WO-1 (14)', 'SO-9 (5)', 'TRF-7 (2)', 'dan 1 transaksi lain']);
    });
});
