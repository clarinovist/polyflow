import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/core/prisma';
import { getActorUserId } from '@/lib/core/actor-context';
import { AuthenticationError, NotFoundError } from '@/lib/errors/errors';
import { serializeData } from '@/lib/utils/utils';
import { BomCostCascadeService } from '@/services/production/bom-cost-cascade-service';

export type CostChangeReason =
    | 'MANUAL'
    | 'PURCHASE_GR'
    | 'STOCK_OPNAME'
    | 'IMPORT'
    | 'BOM_UPDATE'
    | 'BOM_CASCADE';

export type UpdateCostOptions = {
    skipCascade?: boolean;
    defaultOnlyCascade?: boolean;
};

export type ExtendedClient = Prisma.TransactionClient;

/**
 * Server-to-server variant cost update (no auth boundary). Sengaja di luar
 * file 'use server': ekspor di sana bisa dipanggil siapa pun dari browser.
 *
 * Used by Production (boms.ts) and inventory linking (GR flow) where the
 * caller action already enforces its own authorization. Never expose this
 * directly to the UI — use `updateStandardCost` (guarded).
 */
export async function updateStandardCostInternal(
    variantId: string,
    newCost: number,
    reason: CostChangeReason,
    referenceId?: string,
    tx?: Prisma.TransactionClient,
    options?: UpdateCostOptions,
    userId?: string,
) {
    const actorId = userId ?? getActorUserId();
    if (!actorId) throw new AuthenticationError('User ID missing');

    const db = (tx || prisma) as unknown as ExtendedClient;

    const variant = await db.productVariant.findUnique({
        where: { id: variantId },
        select: { standardCost: true },
    });

    if (!variant) throw new NotFoundError('Product Variant', variantId);

    const previousCost = variant.standardCost
        ? Number(variant.standardCost)
        : null;

    // Calculate percentage change
    let changePercent = null;
    if (previousCost !== null && previousCost !== 0) {
        changePercent = ((newCost - previousCost) / previousCost) * 100;
    }

    const execute = async (client: ExtendedClient) => {
        const updatedVariant = await client.productVariant.update({
            where: { id: variantId },
            data: { standardCost: newCost },
        });

        await client.costHistory.create({
            data: {
                productVariantId: variantId,
                previousCost,
                newCost,
                changeReason: reason,
                referenceId,
                changePercent,
                createdById: actorId,
            },
        });

        return serializeData(updatedVariant);
    };

    const updatedVariant = tx
        ? await execute(tx as unknown as ExtendedClient)
        : await prisma.$transaction(async (internalTx) => {
              return await execute(internalTx as unknown as ExtendedClient);
          });

    const cascadeEligibleReasons: CostChangeReason[] = [
        'MANUAL',
        'PURCHASE_GR',
        'STOCK_OPNAME',
        'IMPORT',
    ];
    const shouldCascade =
        !options?.skipCascade && cascadeEligibleReasons.includes(reason);

    if (shouldCascade) {
        await BomCostCascadeService.cascadeFromVariants({
            rootVariantIds: [variantId],
            defaultOnly: options?.defaultOnlyCascade ?? true,
            referenceId: `cost-update:${referenceId || variantId}`,
            userId: actorId,
            tx,
        });
    }

    return updatedVariant;
}
