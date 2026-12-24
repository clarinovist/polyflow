'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { serializeData } from '@/lib/utils/utils';
import { InventoryCoreService } from '@/services/inventory/core-service';
import { InventoryMovementService } from '@/services/inventory/movement-service';
import { InventoryQueryService } from '@/services/inventory/query-service';
import * as AnalyticsService from '@/services/inventory/analytics-service';
import { getStockLedger } from '@/services/inventory/stock-ledger-service';
import {
    bulkAdjustStockSchema,
    BulkAdjustStockValues,
    bulkTransferStockSchema,
    BulkTransferStockValues,
    adjustStockWithBatchSchema,
    AdjustStockWithBatchValues,
} from '@/lib/schemas/inventory';
import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/tools/auth-checks';
import { assertNotReadOnlyFactoryManager } from '@/lib/auth/read-only-role';
import { assertHasAnyRole, STOCK_OPERATOR_ROLES } from '@/lib/auth/role-guards';
import { safeAction, ValidationError } from '@/lib/errors/errors';

const STOCK_OPERATOR_MESSAGE =
    'Hanya admin, gudang, produksi, atau PPIC yang dapat mengubah stok.';

export const getInventoryStats = withTenant(
    async function getInventoryStats(searchParams?: {
        locationId?: string;
        type?: string;
    }) {
        return safeAction(async () => {
            await requireAuth();
            return await InventoryQueryService.getStats(searchParams);
        });
    },
);

export const getLocations = withTenant(async function getLocations() {
    return safeAction(async () => {
        await requireAuth();
        return await InventoryQueryService.getLocations();
    });
});

export const getProductVariants = withTenant(
    async function getProductVariants() {
        return safeAction(async () => {
            await requireAuth();
            return await InventoryQueryService.getProductVariants();
        });
    },
);
export const transferStockBulk = withTenant(async function transferStockBulk(
    data: BulkTransferStockValues,
    _userId?: string,
) {
    return safeAction(async () => {
        const session = await requireAuth();
        assertNotReadOnlyFactoryManager(session.user);
        assertHasAnyRole(
            session.user,
            STOCK_OPERATOR_ROLES,
            STOCK_OPERATOR_MESSAGE,
        );
        const currentUserId = session.user.id;

        const result = bulkTransferStockSchema.safeParse(data);
        if (!result.success) {
            throw new ValidationError(result.error.issues[0].message);
        }

        await InventoryMovementService.transferStockBulk(
            result.data,
            currentUserId,
        );
        // Audit log is already recorded inside the service layer within the transaction
        revalidatePath('/warehouse/inventory');
        revalidatePath('/warehouse/inventory/history');
        revalidatePath('/warehouse');
        if (result.data.productionOrderId) {
            revalidatePath(
                `/production/orders/${result.data.productionOrderId}`,
            );
        }
    });
});

export const adjustStock = withTenant(async function adjustStock(
    data: AdjustStockWithBatchValues,
    _userId?: string,
) {
    return safeAction(async () => {
        const session = await requireAuth();
        assertNotReadOnlyFactoryManager(session.user);
        assertHasAnyRole(
            session.user,
            STOCK_OPERATOR_ROLES,
            STOCK_OPERATOR_MESSAGE,
        );
        const currentUserId = session.user.id;

        const result = adjustStockWithBatchSchema.safeParse(data);
        if (!result.success) {
            throw new ValidationError(result.error.issues[0].message);
        }

        await InventoryMovementService.adjustStock(result.data, currentUserId);
        // Audit log is already recorded inside the service layer within the transaction
        revalidatePath('/warehouse/inventory');
        revalidatePath('/warehouse/inventory/history');
    });
});

export const adjustStockBulk = withTenant(async function adjustStockBulk(
    data: BulkAdjustStockValues,
    _userId?: string,
) {
    return safeAction(async () => {
        const session = await requireAuth();
        assertNotReadOnlyFactoryManager(session.user);
        assertHasAnyRole(
            session.user,
            STOCK_OPERATOR_ROLES,
            STOCK_OPERATOR_MESSAGE,
        );
        const currentUserId = session.user.id;

        const result = bulkAdjustStockSchema.safeParse(data);
        if (!result.success) {
            throw new ValidationError(result.error.issues[0].message);
        }

        await InventoryMovementService.adjustStockBulk(
            result.data,
            currentUserId,
        );
        // Audit log is already recorded inside the service layer within the transaction
        revalidatePath('/warehouse/inventory');
        revalidatePath('/warehouse/inventory/history');
    });
});

export const updateThreshold = withTenant(async function updateThreshold(
    productVariantId: string,
    minStockAlert: number,
) {
    return safeAction(async () => {
        const session = await requireAuth();
        assertNotReadOnlyFactoryManager(session.user);
        assertHasAnyRole(
            session.user,
            STOCK_OPERATOR_ROLES,
            STOCK_OPERATOR_MESSAGE,
        );
        await InventoryCoreService.updateThreshold(
            productVariantId,
            minStockAlert,
        );
        revalidatePath('/dashboard');
        revalidatePath('/warehouse/inventory');
    });
});

export const getInventoryList = withTenant(async function getInventoryList() {
    return safeAction(async () => {
        await requireAuth();
        const inventory = await prisma.inventory.findMany({
            where: {
                productVariant: {
                    product: { productType: { not: 'FIXED_ASSET' } },
                },
            },
            include: {
                productVariant: {
                    include: { product: true },
                },
                location: true,
            },
            orderBy: { updatedAt: 'desc' },
        });
        return serializeData(inventory);
    });
});

export const getStockMovements = withTenant(async function getStockMovements(
    limit = 50,
    startDate?: Date,
    endDate?: Date,
) {
    return safeAction(async () => {
        await requireAuth();
        return await InventoryQueryService.getStockMovements({
            limit,
            startDate,
            endDate,
        });
    });
});

export const getDashboardStats = withTenant(async function getDashboardStats() {
    return safeAction(async () => {
        await requireAuth();
        return await InventoryQueryService.getDashboardStats();
    });
});

export const getSuggestedPurchases = withTenant(
    async function getSuggestedPurchases() {
        return safeAction(async () => {
            await requireAuth();
            return await AnalyticsService.getSuggestedPurchases();
        });
    },
);

export const getInventoryAsOf = withTenant(async function getInventoryAsOf(
    targetDate: Date,
    locationId?: string,
) {
    return safeAction(async () => {
        await requireAuth();
        return await AnalyticsService.getInventoryAsOf(targetDate, locationId);
    });
});
export const getStockLedgerAction = withTenant(
    async function getStockLedgerAction(
        productVariantId: string,
        startDate: Date,
        endDate: Date,
        locationId?: string,
    ) {
        return safeAction(async () => {
            await requireAuth();
            return await getStockLedger(
                productVariantId,
                startDate,
                endDate,
                locationId,
            );
        });
    },
);
export const acknowledgeHandover = withTenant(
    async function acknowledgeHandover(movementId: string) {
        return safeAction(async () => {
            const session = await requireAuth();
            const currentUserId = session.user.id;

            const movement = await (
                await import('@/lib/core/prisma')
            ).prisma.stockMovement.findUnique({ where: { id: movementId } });
            if (!movement)
                throw new ValidationError('Pergerakan stok tidak ditemukan');

            // Append an acknowledgement note to the reference for auditability
            const newReference =
                `${movement.reference || ''}`.trim() +
                ` | ACK:${currentUserId}:${new Date().toISOString()}`;

            await (
                await import('@/lib/core/prisma')
            ).prisma.stockMovement.update({
                where: { id: movementId },
                data: { reference: newReference },
            });

            // Create audit log for traceability
            const { logActivity } = await import('@/lib/tools/audit');
            await logActivity({
                userId: currentUserId,
                action: 'ACKNOWLEDGE_HANDOVER',
                entityType: 'StockMovement',
                entityId: movementId,
                details: `Acknowledged transfer to ${movement.toLocationId}`,
            });

            revalidatePath('/production/inventory');
        });
    },
);

export const getRealtimeStock = withTenant(async function getRealtimeStock(
    locationId: string,
    productVariantId: string,
) {
    return safeAction(async () => {
        await requireAuth();
        const inventory = await (
            await import('@/lib/core/prisma')
        ).prisma.inventory.findUnique({
            where: {
                locationId_productVariantId: { locationId, productVariantId },
            },
            select: { quantity: true },
        });
        return inventory?.quantity.toNumber() || 0;
    });
});
