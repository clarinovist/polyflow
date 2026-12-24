import { prisma } from '@/lib/core/prisma';
import {
    CreatePurchaseReturnValues,
    UpdatePurchaseReturnValues,
} from '@/lib/schemas/returns';
import { PurchaseReturnStatus, MovementType, Prisma } from '@prisma/client';
import { format } from 'date-fns';
import { logActivity } from '@/lib/tools/audit';
import { AutoJournalService } from '../finance/auto-journal-service';
import { InventoryCoreService } from '@/services/inventory/core-service';
import { logger } from '@/lib/config/logger';
import {
    BusinessRuleError,
    ConflictError,
    NotFoundError,
    ValidationError,
} from '@/lib/errors/errors';

/** Jumlah retur per varian, urut id supaya urutan kunci stok deterministik. */
function sumReturnedByVariant(
    items: Array<{
        productVariantId: string;
        returnedQty: Prisma.Decimal.Value;
    }>,
): Array<[string, Prisma.Decimal]> {
    const totals = items.reduce(
        (map, item) =>
            map.set(
                item.productVariantId,
                new Prisma.Decimal(item.returnedQty).plus(
                    map.get(item.productVariantId) ?? 0,
                ),
            ),
        new Map<string, Prisma.Decimal>(),
    );

    return [...totals].sort(([a], [b]) => a.localeCompare(b));
}

/** Retur ini + retur PO lain yang sudah dikirim tidak boleh melebihi penerimaan. */
async function assertWithinReceived(
    tx: Prisma.TransactionClient,
    returnId: string,
    purchaseOrderId: string,
    quantities: Array<[string, Prisma.Decimal]>,
): Promise<void> {
    // Kunci PO: dua retur dari PO yang sama tidak boleh lolos bersamaan.
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${purchaseOrderId} FOR UPDATE`;
    const productVariantId = { in: quantities.map(([variantId]) => variantId) };
    const received = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId, productVariantId },
        select: { productVariantId: true, receivedQty: true },
    });
    const shipped = await tx.purchaseReturnItem.findMany({
        where: {
            productVariantId,
            purchaseReturn: {
                id: { not: returnId },
                purchaseOrderId,
                status: {
                    in: [
                        PurchaseReturnStatus.SHIPPED,
                        PurchaseReturnStatus.COMPLETED,
                    ],
                },
            },
        },
        select: { productVariantId: true, returnedQty: true },
    });
    const receivedByVariant = new Map(
        sumReturnedByVariant(
            received.map((row) => ({
                productVariantId: row.productVariantId,
                returnedQty: row.receivedQty,
            })),
        ),
    );
    const shippedByVariant = new Map(sumReturnedByVariant(shipped));

    for (const [variantId, quantity] of quantities) {
        const receivedQty =
            receivedByVariant.get(variantId) ?? new Prisma.Decimal(0);
        const returnedQty = quantity.plus(shippedByVariant.get(variantId) ?? 0);
        if (returnedQty.gt(receivedQty)) {
            throw new BusinessRuleError(
                `Jumlah retur (${returnedQty.toString()}) melebihi jumlah yang diterima (${receivedQty.toString()}).`,
                { returnId, purchaseOrderId, productVariantId: variantId },
                'RETURN_EXCEEDS_RECEIVED',
            );
        }
    }
}

async function deductReturnStock(
    tx: Prisma.TransactionClient,
    locationId: string,
    quantities: Array<[string, Prisma.Decimal]>,
): Promise<void> {
    for (const [variantId, quantity] of quantities) {
        await InventoryCoreService.validateAndLockStock(
            tx,
            locationId,
            variantId,
            quantity.toNumber(),
        );
        await InventoryCoreService.deductStock(
            tx,
            locationId,
            variantId,
            quantity.toNumber(),
        );
    }
}

export class PurchaseReturnService {
    private static isReturnNumberConflict(error: unknown): boolean {
        if (!error || typeof error !== 'object') return false;

        const prismaError = error as {
            code?: string;
            meta?: { target?: unknown };
        };
        if (prismaError.code !== 'P2002') return false;

        const target = prismaError.meta?.target;
        if (!target) return false;

        if (Array.isArray(target)) {
            return target.includes('returnNumber');
        }

        return String(target).includes('returnNumber');
    }

    static async generateReturnNumber(): Promise<string> {
        const dateStr = format(new Date(), 'yyyyMMdd');
        const prefix = `PR-${dateStr}-`;

        const lastReturn = await prisma.purchaseReturn.findFirst({
            where: { returnNumber: { startsWith: prefix } },
            orderBy: { returnNumber: 'desc' },
        });

        let nextSequence = 1;
        if (lastReturn) {
            const parts = lastReturn.returnNumber.split('-');
            const lastSeq = parseInt(parts[2], 10);
            if (!isNaN(lastSeq)) {
                nextSequence = lastSeq + 1;
            }
        }

        return `${prefix}${nextSequence.toString().padStart(4, '0')}`;
    }

    static async createReturn(
        data: CreatePurchaseReturnValues,
        userId: string,
    ) {
        let totalAmount = 0;
        for (const item of data.items) {
            totalAmount += item.returnedQty * item.unitCost;
        }

        const maxAttempts = 3;
        let attempt = 0;
        let purchaseReturn: Awaited<
            ReturnType<typeof prisma.purchaseReturn.create>
        > | null = null;
        let returnNumber = '';

        while (attempt < maxAttempts && !purchaseReturn) {
            attempt += 1;
            returnNumber = await this.generateReturnNumber();

            try {
                purchaseReturn = await prisma.purchaseReturn.create({
                    data: {
                        returnNumber,
                        purchaseOrderId: data.purchaseOrderId,
                        goodsReceiptId: data.goodsReceiptId,
                        supplierId: data.supplierId,
                        sourceLocationId: data.sourceLocationId,
                        reason: data.reason,
                        notes: data.notes,
                        totalAmount,
                        status: PurchaseReturnStatus.DRAFT,
                        createdById: userId,
                        items: {
                            create: data.items.map((item) => ({
                                productVariantId: item.productVariantId,
                                returnedQty: item.returnedQty,
                                unitCost: item.unitCost,
                                reason: item.reason,
                                notes: item.notes,
                            })),
                        },
                    },
                    include: {
                        items: true,
                    },
                });
            } catch (error) {
                if (this.isReturnNumberConflict(error)) {
                    if (attempt < maxAttempts) {
                        logger.warn(
                            'Detected Purchase Return number collision, retrying createReturn',
                            {
                                module: 'PurchaseReturnService',
                                attempt,
                            },
                        );
                        continue;
                    }

                    throw new ConflictError(
                        'Failed to create Purchase Return due to repeated return number collisions',
                    );
                }
                throw error;
            }
        }

        if (!purchaseReturn) {
            throw new ConflictError(
                'Failed to create Purchase Return due to repeated return number collisions',
            );
        }

        await logActivity({
            userId,
            action: 'CREATE_PURCHASE_RETURN',
            entityType: 'PurchaseReturn',
            entityId: purchaseReturn.id,
            details: `Created draft Purchase Return ${returnNumber}`,
        });

        return purchaseReturn;
    }

    static async updateReturn(
        data: UpdatePurchaseReturnValues,
        userId: string,
    ) {
        if (!data.id) throw new ValidationError('ID retur wajib diisi');

        const existing = await prisma.purchaseReturn.findUnique({
            where: { id: data.id },
        });
        if (!existing) throw new NotFoundError('Purchase Return', data.id);
        if (existing.status !== 'DRAFT')
            throw new BusinessRuleError(
                'Can only update DRAFT returns',
                { status: existing.status, returnId: data.id },
                'INVALID_RETURN_STATUS',
            );

        let totalAmount = existing.totalAmount
            ? Number(existing.totalAmount)
            : 0;

        const updateData: Prisma.PurchaseReturnUncheckedUpdateInput = {
            purchaseOrderId: data.purchaseOrderId,
            goodsReceiptId: data.goodsReceiptId,
            supplierId: data.supplierId,
            sourceLocationId: data.sourceLocationId,
            reason: data.reason,
            notes: data.notes,
        };

        if (data.items) {
            totalAmount = data.items.reduce(
                (sum, item) => sum + item.returnedQty * item.unitCost,
                0,
            );
            updateData.totalAmount = totalAmount;
            updateData.items = {
                deleteMany: {},
                create: data.items.map((item) => ({
                    productVariantId: item.productVariantId,
                    returnedQty: item.returnedQty,
                    unitCost: item.unitCost,
                    reason: item.reason,
                    notes: item.notes,
                })),
            };
        }

        const purchaseReturn = await prisma.purchaseReturn.update({
            where: { id: data.id },
            data: updateData,
        });

        await logActivity({
            userId,
            action: 'UPDATE_PURCHASE_RETURN',
            entityType: 'PurchaseReturn',
            entityId: purchaseReturn.id,
            details: `Updated Purchase Return ${purchaseReturn.returnNumber}`,
        });

        return purchaseReturn;
    }

    static async confirmReturn(id: string, userId: string) {
        const existing = await prisma.purchaseReturn.findUnique({
            where: { id },
        });
        if (!existing) throw new NotFoundError('Purchase Return', id);
        if (existing.status !== 'DRAFT')
            throw new BusinessRuleError(
                'Only DRAFT returns can be confirmed',
                { status: existing.status, returnId: id },
                'INVALID_RETURN_STATUS',
            );

        const updated = await prisma.purchaseReturn.update({
            where: { id },
            data: { status: PurchaseReturnStatus.CONFIRMED },
        });

        await logActivity({
            userId,
            action: 'CONFIRM_PURCHASE_RETURN',
            entityType: 'PurchaseReturn',
            entityId: id,
            details: `Confirmed Purchase Return ${existing.returnNumber}`,
        });

        return updated;
    }

    static async shipReturn(id: string, userId: string) {
        // Stok, status, mutasi, dan jurnal harus berhasil atau batal bersama.
        await prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT id FROM "PurchaseReturn" WHERE id = ${id} FOR UPDATE`;
                const purchaseReturn = await tx.purchaseReturn.findUnique({
                    where: { id },
                    include: { items: true },
                });

                if (!purchaseReturn)
                    throw new NotFoundError('Purchase Return', id);
                if (purchaseReturn.status !== 'CONFIRMED')
                    throw new BusinessRuleError(
                        'Only CONFIRMED returns can be shipped',
                        { status: purchaseReturn.status, returnId: id },
                        'INVALID_RETURN_STATUS',
                    );

                const quantities = sumReturnedByVariant(purchaseReturn.items);
                if (purchaseReturn.purchaseOrderId) {
                    await assertWithinReceived(
                        tx,
                        id,
                        purchaseReturn.purchaseOrderId,
                        quantities,
                    );
                }
                await deductReturnStock(
                    tx,
                    purchaseReturn.sourceLocationId,
                    quantities,
                );

                await tx.purchaseReturn.update({
                    where: { id },
                    data: { status: PurchaseReturnStatus.SHIPPED },
                });

                await tx.stockMovement.createMany({
                    data: purchaseReturn.items.map((item) => ({
                        productVariantId: item.productVariantId,
                        fromLocationId: purchaseReturn.sourceLocationId,
                        toLocationId: null as string | null,
                        quantity: item.returnedQty,
                        type: MovementType.RETURN_OUT,
                        reference: purchaseReturn.returnNumber,
                        createdById: userId,
                    })),
                });

                await logActivity({
                    userId,
                    action: 'SHIP_PURCHASE_RETURN',
                    entityType: 'PurchaseReturn',
                    entityId: id,
                    details: `Shipped items for Purchase Return ${purchaseReturn.returnNumber}`,
                    tx,
                });

                // Debit note
                await AutoJournalService.handlePurchaseReturnShipped(id, tx);
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        );

        return this.getReturnById(id);
    }

    static async completeReturn(id: string, userId: string) {
        const existing = await prisma.purchaseReturn.findUnique({
            where: { id },
        });
        if (!existing) throw new NotFoundError('Purchase Return', id);
        if (existing.status !== 'SHIPPED')
            throw new BusinessRuleError(
                'Only SHIPPED returns can be completed',
                { status: existing.status, returnId: id },
                'INVALID_RETURN_STATUS',
            );

        const updated = await prisma.purchaseReturn.update({
            where: { id },
            data: { status: PurchaseReturnStatus.COMPLETED },
        });

        await logActivity({
            userId,
            action: 'COMPLETE_PURCHASE_RETURN',
            entityType: 'PurchaseReturn',
            entityId: id,
            details: `Completed Purchase Return ${existing.returnNumber}`,
        });

        return updated;
    }

    static async cancelReturn(id: string, userId: string) {
        const existing = await prisma.purchaseReturn.findUnique({
            where: { id },
        });
        if (!existing) throw new NotFoundError('Purchase Return', id);
        if (existing.status === 'SHIPPED' || existing.status === 'COMPLETED') {
            throw new BusinessRuleError(
                'Cannot cancel returns that are already processing or completed',
                { status: existing.status, returnId: id },
                'INVALID_RETURN_STATUS',
            );
        }

        const updated = await prisma.purchaseReturn.update({
            where: { id },
            data: { status: PurchaseReturnStatus.CANCELLED },
        });

        await logActivity({
            userId,
            action: 'CANCEL_PURCHASE_RETURN',
            entityType: 'PurchaseReturn',
            entityId: id,
            details: `Cancelled Purchase Return ${existing.returnNumber}`,
        });

        return updated;
    }

    static async getReturns(filters?: {
        status?: PurchaseReturnStatus;
        supplierId?: string;
        search?: string;
    }) {
        const where: Prisma.PurchaseReturnWhereInput = {};
        if (filters?.status) where.status = filters.status;
        if (filters?.supplierId) where.supplierId = filters.supplierId;
        if (filters?.search) {
            where.OR = [
                {
                    returnNumber: {
                        contains: filters.search,
                        mode: 'insensitive',
                    },
                },
                {
                    purchaseOrder: {
                        orderNumber: {
                            contains: filters.search,
                            mode: 'insensitive',
                        },
                    },
                },
            ];
        }

        return prisma.purchaseReturn.findMany({
            where,
            include: {
                supplier: true,
                purchaseOrder: { select: { orderNumber: true } },
                _count: { select: { items: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
    }

    static async getReturnById(id: string) {
        return prisma.purchaseReturn.findUnique({
            where: { id },
            include: {
                supplier: true,
                purchaseOrder: true,
                goodsReceipt: true,
                sourceLocation: true,
                createdBy: { select: { name: true } },
                items: {
                    include: {
                        productVariant: {
                            include: { product: true },
                        },
                    },
                },
            },
        });
    }
}
