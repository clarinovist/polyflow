vi.mock('@/services/hrd/piece-day-recompute', () => ({
  lockPieceDays: vi.fn(async () => undefined),
  recomputePieceDays: vi.fn(async () => undefined),
}));
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { voidProductionExecutionInTransaction } from '../execution-void-helper';
import { lockPieceDays, recomputePieceDays } from '@/services/hrd/piece-day-recompute';
import { reverseProductionMovementJournal } from '@/services/accounting/production-movement-reversal';
import { reversePackagedExecution } from '../packaging-reversal-service';
import { logActivity } from '@/lib/tools/audit';
import { InventoryCoreService } from '@/services/inventory/core-service';
vi.mock('@/services/accounting/production-movement-reversal', () => ({ reverseProductionMovementJournal: vi.fn() }));
vi.mock('@/lib/core/actor-context', () => ({ getActorUserId: () => 'actor' }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/services/inventory/core-service', () => ({ InventoryCoreService: { deductStock: vi.fn(), incrementStock: vi.fn(), incrementStockWithCost: vi.fn(), validateAndLockStock: vi.fn() } }));
vi.mock('@/services/inventory/reservation-service', () => ({ adjustReservationsForVoidOutput: vi.fn(), cancelSpecificReservation: vi.fn() }));
vi.mock('../packaging-reversal-service', () => ({ reversePackagedExecution: vi.fn() }));
vi.mock('../routing-execution-guard', () => ({ syncProductionRunStatusFromOrders: vi.fn() }));

it('voids output before material and stores unique source edges for both reversals', async () => {
    vi.clearAllMocks();
    const at = new Date();
    const execution = { id: 'execution', productionOrderId: 'wo', quantityProduced: 10, createdAt: at,
        endTime: at, status: 'COMPLETED', productionOrder: { id: 'wo' } };
    const base = { productionOrderId: 'wo', quantity: new Prisma.Decimal(10), cost: new Prisma.Decimal(5), reference: 'Original' };
    const issue = { ...base, id: 'issue', type: 'OUT', productVariantId: 'raw', fromLocationId: 'raw-stock' };
    const output = { ...base, id: 'output', type: 'IN', productVariantId: 'finished', toLocationId: 'output-stock' };
    const db = {
        // Order lock and output-availability lock; the output is still fully in stock.
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: '10' }]),
        inventory: { findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'stock', quantity: new Prisma.Decimal(10), averageCost: new Prisma.Decimal(5) }), update: vi.fn() },
        auditLog: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
        productionExecution: { findUnique: vi.fn().mockResolvedValue(execution), findMany: vi.fn().mockResolvedValue([]),
            count: vi.fn().mockResolvedValue(0), update: vi.fn() },
        productionOrder: { findUniqueOrThrow: vi.fn().mockResolvedValue({ actualQuantity: 10, plannedQuantity: 10 }), update: vi.fn() },
        stockMovement: { findMany: vi.fn().mockResolvedValue([issue, output]), findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn(async ({ data }) => ({ ...data, id: `undo-${data.reversalOfId}` })) },
        materialIssue: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() }, scrapRecord: { deleteMany: vi.fn() }, stockReservation: { updateMany: vi.fn() },
    };
    await voidProductionExecutionInTransaction(db as unknown as Prisma.TransactionClient, 'execution');
    expect(db.stockMovement.create.mock.calls.map(([args]) => args.data.reversalOfId)).toEqual(['output', 'issue']);
    expect(vi.mocked(reverseProductionMovementJournal).mock.calls.map(args => args[1].id)).toEqual(['output', 'issue']);
    expect(db.productionExecution.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'VOIDED' }) }));
});

describe('automatic zero-cost scrap reversal', () => {
    function fixture(downstream = false, quantity = 12, averageCost = 50) {
        vi.clearAllMocks();
        const at = new Date();
        const execution = { id: 'execution', clientRequestId: 'generic-kiosk-request', productionOrderId: 'wo',
            quantityProduced: 10, createdAt: at, endTime: at, status: 'COMPLETED',
            productionOrder: { id: 'wo', actualPackagingEnabled: false } };
        const scrap = { id: 'scrap', productionOrderId: 'wo', productionExecutionId: 'execution', companyOwned: true,
            type: 'IN', productVariantId: 'scrap-sku', toLocationId: 'scrap-stock', quantity: new Prisma.Decimal(2),
            cost: new Prisma.Decimal(0), createdAt: at, reference: 'Production Scrap' };
        const db = {
            $queryRaw: vi.fn(), auditLog: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
            productionExecution: { findUnique: vi.fn().mockResolvedValue(execution), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), update: vi.fn() },
            productionOrder: { findUniqueOrThrow: vi.fn().mockResolvedValue({ actualQuantity: 10, plannedQuantity: 20 }), update: vi.fn() },
            stockMovement: { findMany: vi.fn().mockResolvedValue([scrap]), findFirst: vi.fn(async ({ where }) => where.fromLocationId && downstream ? { id: 'downstream' } : null),
                create: vi.fn(async ({ data }) => ({ ...data, id: 'undo-scrap' })) },
            inventory: { findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'stock', quantity: new Prisma.Decimal(quantity), averageCost: new Prisma.Decimal(averageCost) }), update: vi.fn() },
            materialIssue: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() }, scrapRecord: { deleteMany: vi.fn() }, stockReservation: { updateMany: vi.fn() },
        };
        return { db, tx: db as unknown as Prisma.TransactionClient };
    }
    it.each([[12, 50, 10, 60], [2, 0, 0, 0]])('preserves inventory value and source identity when removing zero-cost scrap', async (qty, cost, remaining, restored) => {
        const { db, tx } = fixture(false, qty, cost);
        await voidProductionExecutionInTransaction(tx, 'execution');
        expect(reversePackagedExecution).not.toHaveBeenCalled();
        expect(db.stockMovement.findMany).toHaveBeenCalledWith({ where: { productionOrderId: 'wo', OR: [
            { createdAt: expect.any(Object), productionExecutionId: null },
            { productionExecutionId: 'execution', reversalOfId: null },
        ] } });
        expect(db.inventory.update).toHaveBeenCalledWith({ where: { id: 'stock' }, data: {
            quantity: new Prisma.Decimal(remaining), averageCost: restored ? new Prisma.Decimal(restored) : 0,
        } });
        expect(db.stockMovement.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            cost: new Prisma.Decimal(0), companyOwned: true, productionExecutionId: 'execution', reversalOfId: 'scrap',
        }) });
    });
    it('still delegates actual-packaging orders to their source reversal pipeline', async () => {
        const { db, tx } = fixture();
        const execution = await db.productionExecution.findUnique();
        execution.productionOrder.actualPackagingEnabled = true;
        vi.mocked(reversePackagedExecution).mockResolvedValue([]);
        await voidProductionExecutionInTransaction(tx, 'execution');
        expect(reversePackagedExecution).toHaveBeenCalledWith(tx, 'execution', 'wo');
        expect(db.stockMovement.findMany).not.toHaveBeenCalled();
    });
    it('rejects a new execution whose legacy time window overlaps a frozen movement', async () => {
        const { db, tx } = fixture();
        db.auditLog.findUnique.mockResolvedValue({ action:'START_PRODUCTION_COST_PERIOD',entityType:'ProductionOrder',entityId:'wo',changes:{version:1,orderId:'wo',movementIds:['scrap'],executionIds:['older-execution'],sourceHash:'a'.repeat(64),executionHash:'b'.repeat(64),fingerprint:'c'.repeat(64),historicalBalances:[]} } as never);
        await expect(voidProductionExecutionInTransaction(tx,'execution')).rejects.toThrow('jendela pembatalan');
        expect(db.stockMovement.create).not.toHaveBeenCalled();
        expect(db.inventory.update).not.toHaveBeenCalled();
    });
    it('rejects consumed scrap before valuation/reversal changes', async () => {
        const { db, tx } = fixture(true);
        await expect(voidProductionExecutionInTransaction(tx, 'execution')).rejects.toThrow('dipindahkan/digunakan');
        expect(db.inventory.update).not.toHaveBeenCalled();
        expect(db.stockMovement.create).not.toHaveBeenCalled();
    });
    it('rejects value left without stock rather than discarding it', async () => {
        const { db, tx } = fixture(false, 2, 10);
        await expect(voidProductionExecutionInTransaction(tx, 'execution')).rejects.toThrow('Nilai stok affal');
        expect(db.inventory.update).not.toHaveBeenCalled();
    });
});

describe('mutasi manual di jendela waktu dan status SPK', () => {
    const at = new Date('2026-12-20T09:00:00Z');
    function fixture(orderStatus: string) {
        vi.clearAllMocks();
        const execution = { id: 'execution', productionOrderId: 'wo', quantityProduced: 10, createdAt: at,
            endTime: at, status: 'COMPLETED', productionOrder: { id: 'wo' } };
        const base = { productionOrderId: 'wo', productionExecutionId: null, type: 'OUT', productVariantId: 'raw',
            fromLocationId: 'wip', quantity: new Prisma.Decimal(10), createdAt: at };
        const db = {
            $queryRaw: vi.fn().mockResolvedValue([]),
            auditLog: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
            productionExecution: { findUnique: vi.fn().mockResolvedValue(execution), findMany: vi.fn().mockResolvedValue([]),
                count: vi.fn().mockResolvedValue(0), update: vi.fn() },
            productionOrder: { findUniqueOrThrow: vi.fn().mockResolvedValue({ status: orderStatus, actualQuantity: 10, plannedQuantity: 10 }), update: vi.fn() },
            stockMovement: { findMany: vi.fn().mockResolvedValue([
                { ...base, id: 'backflush', cost: new Prisma.Decimal(5), reference: 'Backflush (Batch): WO#SPK-1' },
                { ...base, id: 'manual', cost: new Prisma.Decimal(7), reference: 'PROD-ADHOC-SPK-1 REQ:x' },
            ]), findFirst: vi.fn().mockResolvedValue(null),
                create: vi.fn(async ({ data }) => ({ ...data, id: `undo-${data.reversalOfId}` })) },
            materialIssue: { findMany: vi.fn().mockResolvedValue([
                { id: 'staged', productVariantId: 'raw', quantity: new Prisma.Decimal(10),
                    issuedAt: new Date('2026-12-20T07:00:00Z'), stagedSourceId: null },
            ]), update: vi.fn() },
            scrapRecord: { deleteMany: vi.fn() }, stockReservation: { updateMany: vi.fn() },
        };
        return { db, tx: db as unknown as Prisma.TransactionClient };
    }

    it('hanya membalik backflush, dengan harga aslinya, dan memulihkan bahan staged', async () => {
        const { db, tx } = fixture('IN_PROGRESS');
        await voidProductionExecutionInTransaction(tx, 'execution');
        expect(db.stockMovement.create.mock.calls.map(([args]) => args.data.reversalOfId)).toEqual(['backflush']);
        expect(InventoryCoreService.incrementStockWithCost).toHaveBeenCalledWith(tx, 'wip', 'raw', 10, 5);
        expect(db.materialIssue.update.mock.calls).toEqual([[{ where: { id: 'staged' }, data: { status: 'STAGED' } }]]);
    });

    it('membiarkan SPK yang sudah dibatalkan tetap CANCELLED', async () => {
        const { db, tx } = fixture('CANCELLED');
        await voidProductionExecutionInTransaction(tx, 'execution');
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' }, data: { actualQuantity: 0, status: 'CANCELLED' },
        });
        expect(db.stockReservation.updateMany).not.toHaveBeenCalled();
    });
});

describe('void source identity contract', () => {
    it('retains the database unique reversal edge in the existing schema', async () => {
        const { readFileSync } = await import('node:fs');
        expect(readFileSync('prisma/schema.prisma', 'utf8')).toMatch(/reversalOfId\s+String\?\s+@unique/);
    });
});

describe('SPK actualEndDate maintenance on execution void', () => {
    const oldEndDate = new Date('2026-10-20T02:08:00.000Z');
    const earlierEndDate = new Date('2026-10-19T14:00:00.000Z');

    function orderFixture(options: {
        orderStatus?: string;
        actualQuantity?: number;
        plannedQuantity?: number;
        actualEndDate?: Date | null;
        activeExecutionsCount?: number;
        remainingLastOutput?: Date | null;
    } = {}) {
        vi.clearAllMocks();
        const at = new Date('2026-10-20T02:08:00.000Z');
        const execution = {
            id: 'execution',
            productionOrderId: 'wo',
            quantityProduced: 20,
            createdAt: at,
            endTime: at,
            status: 'COMPLETED',
            productionOrder: { id: 'wo', actualPackagingEnabled: false },
        };
        const db = {
            $queryRaw: vi.fn(),
            auditLog: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
            productionExecution: {
                findUnique: vi.fn().mockResolvedValue(execution),
                findMany: vi.fn().mockResolvedValue([]),
                count: vi.fn().mockResolvedValue(options.activeExecutionsCount ?? 1),
                aggregate: vi.fn().mockResolvedValue({ _max: { endTime: options.remainingLastOutput ?? null } }),
                update: vi.fn(),
            },
            productionOrder: {
                findUniqueOrThrow: vi.fn().mockResolvedValue({
                    id: 'wo',
                    status: options.orderStatus ?? 'COMPLETED',
                    actualQuantity: options.actualQuantity ?? 100,
                    plannedQuantity: options.plannedQuantity ?? 100,
                    actualEndDate: options.actualEndDate === undefined ? oldEndDate : options.actualEndDate,
                }),
                update: vi.fn(),
            },
            stockMovement: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
            materialIssue: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
            scrapRecord: { deleteMany: vi.fn() },
            stockReservation: { updateMany: vi.fn() },
        };
        return { db, tx: db as unknown as Prisma.TransactionClient };
    }

    it('clears actualEndDate and audits when void reopens COMPLETED to IN_PROGRESS', async () => {
        const { db, tx } = orderFixture({ orderStatus: 'COMPLETED', actualQuantity: 100, plannedQuantity: 100, activeExecutionsCount: 1 });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionOrder.update).toHaveBeenCalledTimes(1);
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 80, status: 'IN_PROGRESS', actualEndDate: null },
        });
        expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
            action: 'VOID_PRODUCTION_EXECUTION',
            entityId: 'execution',
            changes: { orderActualEndDate: { from: oldEndDate.toISOString(), to: null } },
            tx,
        }));
    });

    it('clears actualEndDate and audits when void reopens COMPLETED to DRAFT', async () => {
        const { db, tx } = orderFixture({ orderStatus: 'COMPLETED', actualQuantity: 20, plannedQuantity: 20, activeExecutionsCount: 0 });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionOrder.update).toHaveBeenCalledTimes(1);
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 0, status: 'DRAFT', actualEndDate: null },
        });
        expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
            action: 'VOID_PRODUCTION_EXECUTION',
            entityId: 'execution',
            changes: { orderActualEndDate: { from: oldEndDate.toISOString(), to: null } },
            tx,
        }));
    });

    it('recalculates actualEndDate excluding the voided execution when status stays COMPLETED', async () => {
        const { db, tx } = orderFixture({
            orderStatus: 'COMPLETED',
            actualQuantity: 120,
            plannedQuantity: 100,
            activeExecutionsCount: 1,
            remainingLastOutput: earlierEndDate,
        });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionExecution.aggregate).toHaveBeenCalledWith({
            _max: { endTime: true },
            where: {
                productionOrderId: 'wo',
                id: { not: 'execution' },
                status: { not: 'VOIDED' },
                quantityProduced: { gt: 0 },
            },
        });
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 100, status: 'COMPLETED', actualEndDate: earlierEndDate },
        });
        expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
            action: 'VOID_PRODUCTION_EXECUTION',
            entityId: 'execution',
            changes: { orderActualEndDate: { from: oldEndDate.toISOString(), to: earlierEndDate.toISOString() } },
            tx,
        }));
    });

    it('keeps the existing actualEndDate when status stays COMPLETED and no remaining output exists', async () => {
        const { db, tx } = orderFixture({
            orderStatus: 'COMPLETED',
            actualQuantity: 120,
            plannedQuantity: 100,
            activeExecutionsCount: 1,
            remainingLastOutput: null,
        });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 100, status: 'COMPLETED' },
        });
        expect(vi.mocked(logActivity).mock.calls[0][0]).not.toHaveProperty('changes');
    });

    it('does not populate actualEndDate on a legacy COMPLETED SPK whose actualEndDate is null', async () => {
        const { db, tx } = orderFixture({
            orderStatus: 'COMPLETED',
            actualQuantity: 120,
            plannedQuantity: 100,
            actualEndDate: null,
            activeExecutionsCount: 1,
            remainingLastOutput: earlierEndDate,
        });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionExecution.aggregate).not.toHaveBeenCalled();
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 100, status: 'COMPLETED' },
        });
        expect(vi.mocked(logActivity).mock.calls[0][0]).not.toHaveProperty('changes');
    });

    it('does not touch actualEndDate when the order is not COMPLETED', async () => {
        const { db, tx } = orderFixture({
            orderStatus: 'IN_PROGRESS',
            actualQuantity: 80,
            plannedQuantity: 100,
            actualEndDate: null,
            activeExecutionsCount: 1,
        });

        await voidProductionExecutionInTransaction(tx, 'execution');

        expect(db.productionExecution.aggregate).not.toHaveBeenCalled();
        expect(db.productionOrder.update).toHaveBeenCalledWith({
            where: { id: 'wo' },
            data: { actualQuantity: 60, status: 'IN_PROGRESS' },
        });
        expect(vi.mocked(logActivity).mock.calls[0][0]).not.toHaveProperty('changes');
    });
});

it('locks and recomputes the operator-day of the voided execution', async () => {
    vi.clearAllMocks();
    const at = new Date('2026-12-10T01:00:00Z');
    const execution = { id: 'execution', productionOrderId: 'wo', operatorId: 'op-1', quantityProduced: 10, createdAt: at,
        startTime: at, endTime: at, status: 'COMPLETED', productionOrder: { id: 'wo' } };
    const base = { productionOrderId: 'wo', quantity: new Prisma.Decimal(10), cost: new Prisma.Decimal(5), reference: 'Original' };
    const issue = { ...base, id: 'issue', type: 'OUT', productVariantId: 'raw', fromLocationId: 'raw-stock' };
    const output = { ...base, id: 'output', type: 'IN', productVariantId: 'finished', toLocationId: 'output-stock' };
    const db = {
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: '10' }]),
        inventory: { findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'stock', quantity: new Prisma.Decimal(10), averageCost: new Prisma.Decimal(5) }), update: vi.fn() },
        auditLog: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
        productionExecution: { findUnique: vi.fn().mockResolvedValue(execution), findMany: vi.fn().mockResolvedValue([]),
            count: vi.fn().mockResolvedValue(0), update: vi.fn() },
        productionOrder: { findUniqueOrThrow: vi.fn().mockResolvedValue({ actualQuantity: 10, plannedQuantity: 10 }), update: vi.fn() },
        stockMovement: { findMany: vi.fn().mockResolvedValue([issue, output]), findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn(async ({ data }) => ({ ...data, id: `undo-${data.reversalOfId}` })) },
        materialIssue: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() }, scrapRecord: { deleteMany: vi.fn() }, stockReservation: { updateMany: vi.fn() },
    };
    await voidProductionExecutionInTransaction(db as unknown as Prisma.TransactionClient, 'execution');
    expect(lockPieceDays).toHaveBeenCalledWith(db, [execution]);
    expect(vi.mocked(lockPieceDays).mock.invocationCallOrder[0]).toBeLessThan(
        db.productionExecution.update.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(recomputePieceDays).toHaveBeenCalledWith(db, [execution]);
});
