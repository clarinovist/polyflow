import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
    isExecutionWindowMovement,
    removeVoidedOutput,
    restoreVoidedMaterialIssues,
    returnVoidedMaterial,
} from '../execution-void-inventory';
import { InventoryCoreService } from '@/services/inventory/core-service';

vi.mock('@/services/inventory/core-service', () => ({
    InventoryCoreService: {
        deductStock: vi.fn(),
        incrementStock: vi.fn(),
        incrementStockWithCost: vi.fn(),
    },
}));

const dec = (value: number) => new Prisma.Decimal(value);
const asTx = (db: unknown) => db as Prisma.TransactionClient;

beforeEach(() => vi.clearAllMocks());

describe('isExecutionWindowMovement', () => {
    it.each([
        'PROD-ISSUE-SPK-1',
        'PROD-CONSOL-ISSUE-SPK-1',
        'PROD-ADHOC-SPK-1 REQ:abc',
        'PROD-ADDITIONAL-SPK-1 REQ:abc',
        'VOID Issue: SPK-1',
        'MAINT-SPK-1 NEED:abc',
        'Production Scrap: SPK-1 [SCRAP:abc]',
    ])('menolak mutasi manual %s', (reference) => {
        expect(isExecutionWindowMovement({ productionExecutionId: null, reference })).toBe(false);
    });

    it.each([
        'Backflush (Batch): WO#SPK-1',
        'Production Output: WO#SPK-1 | RESERVE:r1',
        'Production Scrap: SPK-1',
        'Acuan lama',
        null,
    ])('menerima mutasi eksekusi %s', (reference) => {
        expect(isExecutionWindowMovement({ productionExecutionId: null, reference })).toBe(true);
    });

    it('selalu menerima mutasi yang terhubung langsung ke eksekusi', () => {
        expect(isExecutionWindowMovement({
            productionExecutionId: 'e1', reference: 'PROD-ISSUE-SPK-1',
        })).toBe(true);
    });
});

describe('removeVoidedOutput', () => {
    function setup(quantity: number, averageCost: number | null) {
        return {
            inventory: {
                findUniqueOrThrow: vi.fn().mockResolvedValue({
                    id: 'stock', quantity: dec(quantity),
                    averageCost: averageCost === null ? null : dec(averageCost),
                }),
                update: vi.fn(),
            },
        };
    }
    const output = { productVariantId: 'fg', toLocationId: 'gudang', quantity: dec(10), cost: dec(200) };

    it('memulihkan harga rata-rata sebelum hasil yang dibatalkan masuk', async () => {
        // 10 @100 + 10 @200 = 20 @150; keluarkan 10 @200 → 10 @100.
        const db = setup(20, 150);
        await removeVoidedOutput(asTx(db), output);
        expect(db.inventory.update).toHaveBeenCalledWith({
            where: { id: 'stock' }, data: { quantity: dec(10), averageCost: dec(100) },
        });
    });

    it.each([
        ['stok habis', 10, 200],
        ['nilai sisa negatif', 15, 50],
        ['harga rata-rata tidak diketahui', 20, null],
    ])('hanya mengurangi jumlah bila %s', async (_label, quantity, averageCost) => {
        const db = setup(quantity, averageCost);
        await removeVoidedOutput(asTx(db), output);
        expect(db.inventory.update).not.toHaveBeenCalled();
        expect(InventoryCoreService.deductStock).toHaveBeenCalledWith(db, 'gudang', 'fg', 10);
    });
});

describe('returnVoidedMaterial', () => {
    const material = { productVariantId: 'raw', fromLocationId: 'wip', quantity: dec(4) };
    const setup = (averageCost: number | null) => ({
        inventory: { findUnique: vi.fn().mockResolvedValue({
            averageCost: averageCost === null ? null : dec(averageCost),
        }) },
    });

    it('mengembalikan bahan dengan harga saat dipakai', async () => {
        const db = setup(70);
        await returnVoidedMaterial(asTx(db), { ...material, cost: dec(50) });
        expect(InventoryCoreService.incrementStockWithCost).toHaveBeenCalledWith(db, 'wip', 'raw', 4, 50);
    });

    it.each([
        ['harga mutasi kosong', null, 70],
        ['harga nol dan rata-rata tidak diketahui', dec(0), null],
    ])('hanya menambah jumlah bila %s', async (_label, cost, averageCost) => {
        const db = setup(averageCost);
        await returnVoidedMaterial(asTx(db), { ...material, cost });
        expect(InventoryCoreService.incrementStockWithCost).not.toHaveBeenCalled();
        expect(InventoryCoreService.incrementStock).toHaveBeenCalledWith(db, 'wip', 'raw', 4);
    });
});

describe('restoreVoidedMaterialIssues', () => {
    const consumedAt = new Date('2026-12-20T09:00:00Z');
    const stagedAt = new Date('2026-12-20T07:00:00Z');
    const issuedBefore = { lte: new Date('2026-12-20T09:00:30Z') };
    const returned = (quantity: number) => [
        { productVariantId: 'raw', quantity: dec(quantity), createdAt: consumedAt },
    ];
    const issue = (over: Record<string, unknown>) => ({
        id: 'i', productionOrderId: 'wo', productVariantId: 'raw', quantity: dec(5), issuedAt: consumedAt,
        stagedSourceId: null, locationId: 'wip', createdById: 'u', batchId: null, ...over,
    });
    const setup = (issues: unknown[]) => ({
        materialIssue: { findMany: vi.fn().mockResolvedValue(issues), update: vi.fn(), create: vi.fn() },
    });
    const run = (db: unknown, quantity: number) => restoreVoidedMaterialIssues(asTx(db), {
        productionOrderId: 'wo', issuedAt: issuedBefore, returned: returned(quantity),
    });

    it('membatalkan catatan backflush murni', async () => {
        const db = setup([issue({ id: 'murni' })]);
        await run(db, 5);
        expect(db.materialIssue.update.mock.calls).toEqual([[{ where: { id: 'murni' }, data: { status: 'VOIDED' } }]]);
    });

    it('mengembalikan bahan staged yang dipakai menjadi STAGED', async () => {
        const db = setup([issue({ id: 'staged', issuedAt: stagedAt })]);
        await run(db, 5);
        expect(db.materialIssue.update).toHaveBeenCalledWith({ where: { id: 'staged' }, data: { status: 'STAGED' } });
    });

    it('mengembalikan potongan staged dan sisanya sebagai backflush', async () => {
        const db = setup([
            issue({ id: 'lebih', quantity: dec(2) }),
            issue({ id: 'potongan', quantity: dec(3), stagedSourceId: 'asal' }),
        ]);
        await run(db, 5);
        expect(db.materialIssue.update.mock.calls).toEqual([
            [{ where: { id: 'lebih' }, data: { status: 'VOIDED' } }],
            [{ where: { id: 'potongan' }, data: { status: 'STAGED' } }],
        ]);
    });

    it('memecah catatan yang lebih besar daripada jumlah yang dibalik', async () => {
        const db = setup([issue({ id: 'besar', quantity: dec(8), issuedAt: stagedAt })]);
        await run(db, 5);
        expect(db.materialIssue.update).toHaveBeenCalledWith({ where: { id: 'besar' }, data: { quantity: dec(3) } });
        expect(db.materialIssue.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            quantity: dec(5), status: 'STAGED', issuedAt: stagedAt, productVariantId: 'raw', locationId: 'wip',
        }) });
    });

    it('berhenti setelah jumlah yang dibalik terpenuhi dan mengabaikan permintaan tambahan', async () => {
        const db = setup([issue({ id: 'milik-ini' }), issue({ id: 'eksekusi-lain', issuedAt: stagedAt })]);
        await run(db, 5);
        expect(db.materialIssue.update).toHaveBeenCalledTimes(1);
        expect(db.materialIssue.findMany).toHaveBeenCalledWith({
            where: {
                productionOrderId: 'wo', productVariantId: { in: ['raw'] }, status: 'ISSUED',
                productionExecutionId: null, additionalMaterialRequest: { is: null }, issuedAt: issuedBefore,
            },
            orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }],
        });
    });

    it('mengecualikan catatan yang dibekukan periode biaya', async () => {
        const db = setup([]);
        await restoreVoidedMaterialIssues(asTx(db), {
            productionOrderId: 'wo', issuedAt: issuedBefore, returned: returned(5), frozenIssueIds: ['beku'],
        });
        expect(db.materialIssue.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: { notIn: ['beku'] } }),
        }));
    });

    it('tidak menyentuh catatan apa pun bila tidak ada bahan yang dibalik', async () => {
        const db = setup([]);
        await restoreVoidedMaterialIssues(asTx(db), { productionOrderId: 'wo', issuedAt: issuedBefore, returned: [] });
        expect(db.materialIssue.findMany).not.toHaveBeenCalled();
    });
});
