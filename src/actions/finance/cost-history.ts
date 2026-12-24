'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { requireFinanceAccess, requireFinanceMutation } from '@/lib/auth/finance-access';
import { serializeData } from '@/lib/utils/utils';
import { Prisma } from '@prisma/client';
import { safeAction, AuthenticationError } from '@/lib/errors/errors';
import {
    updateStandardCostInternal,
    type CostChangeReason,
    type ExtendedClient,
    type UpdateCostOptions,
} from '@/services/accounting/standard-cost-service';

export const getCostHistory = withTenant(async function getCostHistory(
    variantId: string,
) {
    return safeAction(async () => {
        await requireFinanceAccess();

        const db = prisma as unknown as ExtendedClient;
        const history = await db.costHistory.findMany({
            where: { productVariantId: variantId },
            include: {
                createdBy: {
                    select: { name: true },
                },
            },
            orderBy: { createdAt: 'desc' },
        });

        return serializeData(history);
    });
});

export const updateStandardCost = withTenant(async function updateStandardCost(
    variantId: string,
    newCost: number,
    reason: CostChangeReason,
    referenceId?: string,
    tx?: Prisma.TransactionClient,
    options?: UpdateCostOptions,
) {
    return safeAction(async () => {
        const session = await requireFinanceMutation();
        const userId = session?.user?.id;

        if (!userId) throw new AuthenticationError('User ID missing');

        return updateStandardCostInternal(
            variantId,
            newCost,
            reason,
            referenceId,
            tx,
            options,
            userId,
        );
    });
});
