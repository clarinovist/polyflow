'use server';

import { withTenant } from '@/lib/core/tenant';
import { requireAuthOrKioskOperator } from '@/lib/auth/session-or-kiosk';
import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import {
    safeAction,
    BusinessRuleError,
    isNextControlFlowError,
} from '@/lib/errors/errors';
import {
    requireAuth,
    requirePlanningRole,
    requireProductionLeaderRole,
} from '@/lib/tools/auth-checks';
import {
    createProductionOrderSchema,
    CreateProductionOrderValues,
    updateProductionOrderSchema,
    UpdateProductionOrderValues,
    setProductionOrderPackagingModeSchema,
    SetProductionOrderPackagingModeValues,
    } from '@/lib/schemas/production';
import { serializeData } from '@/lib/utils/utils';
import {
    ProductionStatus,
    Prisma,
    ProductType,
    BomCategory,
} from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { ProductionService } from '@/services/production/production-service';
import {
    PRODUCTION_ORDERS_LIST_DEFAULT_PAGE_SIZE,
    PRODUCTION_ORDERS_LIST_ROUTE,
} from '@/lib/constants/production';

export const getInitData = withTenant(async function getInitData() {
    return safeAction(async () => {
        await requireAuth();
        try {
            const data = await ProductionService.getInitData();
            return serializeData(data);
        } catch (error) {
            logger.error('Failed to get init data', {
                error,
                module: 'ProductionActions',
            });
            return {
                boms: [],
                machines: [],
                locations: [],
                operators: [],
                helpers: [],
                workShifts: [],
                rawMaterials: [],
                customers: [],
                machineStageMap: {},
            };
        }
    });
});

// Alias for backward compatibility
export const getProductionFormData = getInitData;

export const createProductionOrder = withTenant(
    async function createProductionOrder(
        data: CreateProductionOrderValues & { createPath?: string },
    ) {
        return safeAction(async () => {
            const { createPath, ...orderData } = data;
            const result = createProductionOrderSchema.safeParse(orderData);
            if (!result.success) {
                throw new BusinessRuleError(result.error.issues[0].message);
            }

            try {
                const session = await requirePlanningRole();

                const order = await ProductionService.createOrder({
                    ...result.data,
                    userId: session.user.id,
                });

                // C6: Log create path for analytics
                if (createPath) {
                    logger.info('Production order created', {
                        orderId: order.id,
                        createPath,
                        module: 'ProductionActions',
                    });
                }

                revalidatePath('/production');
                revalidatePath('/sales');
                return serializeData(order);
            } catch (error) {
                if (isNextControlFlowError(error)) throw error;
                if (error instanceof BusinessRuleError) throw error;
                logger.error('Failed to create production order', {
                    error,
                    module: 'ProductionActions',
                });
                throw new BusinessRuleError(
                    'Failed to create work order. Please verify input and try again.',
                );
            }
        });
    },
);

export const quickCreateProductionOrder = withTenant(
    async function quickCreateProductionOrder(data: {
        bomId: string;
        plannedQuantity: number;
        machineId: string;
        /**
         * Optional: client-generated idempotency key.
         * If provided, duplicate create within 60s returns existing order.
         */
        clientRequestId?: string;
        notes?: string;
        priority?: 'URGENT' | 'NORMAL' | 'LOW';
    }) {
        return safeAction(async () => {
            try {
                const session = await requireProductionLeaderRole();

                const { bomId, plannedQuantity, machineId } = data;

                if (!bomId || plannedQuantity <= 0 || !machineId) {
                    throw new BusinessRuleError(
                        'Produk, jumlah, dan mesin wajib diisi',
                    );
                }

                const {
                    resolveOutputLocationId,
                    stageFromBomCategory,
                    isInactiveLocation,
                    isRiskyOutputLocation,
                } = await import('@/lib/locations/resolve-location');

                const bom = await prisma.bom.findUnique({
                    where: { id: bomId },
                    select: { category: true },
                });

                const allLocations = await prisma.location.findMany({
                    select: {
                        id: true,
                        name: true,
                        slug: true,
                        locationPurpose: true,
                    },
                });

                const stage = stageFromBomCategory(bom?.category);
                let locationId = resolveOutputLocationId(
                    allLocations,
                    stage,
                    false,
                );

                const targetLoc = allLocations.find((l) => l.id === locationId);
                // Last resort: first active & non-risky location (never prefer inactive / supplies / RM)
                if (!locationId || isRiskyOutputLocation(targetLoc)) {
                    const activeNonRisky = allLocations.find(
                        (l) =>
                            !isInactiveLocation(l) && !isRiskyOutputLocation(l),
                    );
                    locationId = activeNonRisky?.id || '';
                }

                if (!locationId) {
                    throw new BusinessRuleError(
                        `Lokasi output untuk stage ${stage} tidak ditemukan. Periksa master lokasi / locationPurpose.`,
                    );
                }

                const { clientRequestId, notes, priority } = data as {
                    clientRequestId?: string;
                    notes?: string;
                    priority?: 'URGENT' | 'NORMAL' | 'LOW';
                };

                const finalNotes = notes || 'Quick SPK — supervisor mobile';

                let order;
                try {
                    order = await ProductionService.quickCreateOrder({
                        bomId,
                        plannedQuantity,
                        machineId,
                        locationId,
                        userId: session.user.id,
                        notes: finalNotes,
                        priority,
                        clientRequestId,
                    });
                } catch (err) {
                    if (
                        err instanceof Prisma.PrismaClientKnownRequestError &&
                        err.code === 'P2002' &&
                        Array.isArray(err.meta?.target) &&
                        (err.meta.target as string[]).includes(
                            'clientRequestId',
                        ) &&
                        clientRequestId
                    ) {
                        const existing = await prisma.productionOrder.findFirst(
                            {
                                where: { clientRequestId },
                            },
                        );
                        if (existing) return serializeData(existing);
                    }
                    throw err;
                }

                revalidatePath('/production');
                revalidatePath('/production/daily');
                revalidatePath('/production/mobile');
                revalidatePath('/production/mobile/tasks');
                revalidatePath('/kiosk/jobs');
                return serializeData(order);
            } catch (error) {
                if (isNextControlFlowError(error)) throw error;
                if (error instanceof BusinessRuleError) throw error;
                logger.error('Failed to quick create production order', {
                    error,
                    module: 'ProductionActions',
                });
                throw new BusinessRuleError(
                    'Gagal membuat order produksi. Periksa input dan coba lagi.',
                );
            }
        });
    },
);

type ProductionOrdersFilter = {
    status?: ProductionStatus;
    machineId?: string;
    productTypes?: ProductType[];
    bomCategories?: BomCategory[];
    q?: string;
    late?: boolean;
    // Only meant for getProductionOrdersList's default (unfiltered) view — the
    // plain getProductionOrders() consumers (schedule/MRP/kiosk/machines/
    // warehouse-materials) never pass this and must keep seeing every status.
    excludeCompleted?: boolean;
};

function buildProductionOrdersWhere(
    filters?: ProductionOrdersFilter,
): Prisma.ProductionOrderWhereInput {
    const where: Prisma.ProductionOrderWhereInput = {};
    const bomWhere: Prisma.BomWhereInput = {};

    if (filters?.status) {
        where.status = filters.status;
    } else if (filters?.excludeCompleted) {
        where.status = { not: 'COMPLETED' };
    }
    if (filters?.machineId) {
        where.machineId = filters.machineId;
    }
    if (filters?.late) {
        // late implies status in [RELEASED, IN_PROGRESS] + plannedEndDate < now
        if (filters?.status) {
            // Keep status if it's one of late statuses, else still apply late window
            where.status = filters.status;
        } else {
            where.status = {
                in: ['RELEASED', 'IN_PROGRESS'] as ProductionStatus[],
            };
        }
        where.plannedEndDate = { lt: new Date() };
    }
    if (filters?.productTypes && filters.productTypes.length > 0) {
        bomWhere.productVariant = {
            product: {
                productType: {
                    in: filters.productTypes,
                },
            },
        };
    }

    if (filters?.bomCategories && filters.bomCategories.length > 0) {
        bomWhere.category = {
            in: filters.bomCategories,
        };
    }

    // Build AND clauses so category/BOM filters compose cleanly with search OR
    const andParts: Prisma.ProductionOrderWhereInput[] = [];

    if (Object.keys(bomWhere).length > 0) {
        andParts.push({ bom: { is: bomWhere } });
    }

    const q = filters?.q?.trim();
    if (q) {
        andParts.push({
            OR: [
                {
                    orderNumber: {
                        contains: q,
                        mode: 'insensitive' as const,
                    },
                },
                {
                    bom: {
                        is: {
                            name: {
                                contains: q,
                                mode: 'insensitive' as const,
                            },
                        },
                    },
                },
                {
                    bom: {
                        is: {
                            productVariant: {
                                is: {
                                    name: {
                                        contains: q,
                                        mode: 'insensitive' as const,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    machine: {
                        is: {
                            code: {
                                contains: q,
                                mode: 'insensitive' as const,
                            },
                        },
                    },
                },
            ],
        });
    }

    if (andParts.length === 1) {
        Object.assign(where, andParts[0]);
    } else if (andParts.length > 1) {
        where.AND = andParts;
    }

    return where;
}

export const getProductionOrders = withTenant(
    async function getProductionOrders(filters?: ProductionOrdersFilter) {
        await requireAuthOrKioskOperator();
        const where = buildProductionOrdersWhere(filters);

        const orders = await prisma.productionOrder.findMany({
            where,
            select: {
                id: true,
                orderNumber: true,
                status: true,
                plannedQuantity: true,
                plannedEnteredQuantity: true,
                plannedEnteredUnit: true,
                plannedConversionFactorSnapshot: true,
                actualQuantity: true,
                plannedStartDate: true,
                plannedEndDate: true,
                actualStartDate: true,
                actualEndDate: true,
                createdAt: true,
                isMaklon: true,
                priority: true,
                machineId: true,
                materialConsumptionMode: true,
                materialConsumptionLocationId: true,
                bom: {
                    select: {
                        id: true,
                        name: true,
                        category: true,
                        outputQuantity: true,
                        // Needed by /production/mrp shortage analysis (BOM explode)
                        items: {
                            select: {
                                productVariantId: true,
                                quantity: true,
                                productVariant: {
                                    select: {
                                        id: true,
                                        name: true,
                                        skuCode: true,
                                        primaryUnit: true,
                                    },
                                },
                            },
                        },
                        productVariant: {
                            select: {
                                id: true,
                                name: true,
                                skuCode: true,
                                primaryUnit: true,
                                salesUnit: true,
                                conversionFactor: true,
                                product: {
                                    select: { id: true, name: true },
                                },
                            },
                        },
                    },
                },
                machine: {
                    select: {
                        id: true,
                        name: true,
                        code: true,
                        locationId: true,
                        type: true,
                    },
                },
                location: {
                    select: { id: true, name: true },
                },
                salesOrder: {
                    select: {
                        id: true,
                        orderNumber: true,
                        orderType: true,
                        customer: {
                            select: {
                                id: true,
                                name: true,
                            },
                        },
                    },
                },
                shifts: {
                    select: {
                        id: true,
                        shiftName: true,
                        startTime: true,
                        endTime: true,
                        operator: {
                            select: { id: true, name: true, code: true },
                        },
                        helpers: {
                            select: { id: true, name: true, code: true },
                        },
                    },
                },
                plannedMaterials: {
                    select: {
                        sourceLocationId: true,
                        id: true,
                        productVariantId: true,
                        quantity: true,
                        productVariant: {
                            select: {
                                id: true,
                                name: true,
                                skuCode: true,
                                primaryUnit: true,
                                product: {
                                    select: {
                                        id: true,
                                        name: true,
                                    },
                                },
                            },
                        },
                    },
                },
                materialIssues: {
                    select: {
                        id: true,
                        productVariantId: true,
                        quantity: true,
                        status: true,
                        productVariant: {
                            select: {
                                id: true,
                                name: true,
                                primaryUnit: true,
                            },
                        },
                    },
                },
            },
            orderBy: {
                createdAt: 'desc',
            },
        });

        return orders.map((order) => ({
            ...order,
            plannedQuantity: order.plannedQuantity.toNumber(),
            plannedEnteredQuantity:
                order.plannedEnteredQuantity?.toNumber() ?? null,
            plannedConversionFactorSnapshot:
                order.plannedConversionFactorSnapshot?.toNumber() ?? null,
            actualQuantity: order.actualQuantity?.toNumber() ?? null,
            bom: order.bom
                ? {
                      ...order.bom,
                      outputQuantity: order.bom.outputQuantity.toNumber(),
                      items: (order.bom.items || []).map((item) => ({
                          ...item,
                          quantity: item.quantity.toNumber(),
                      })),
                  }
                : order.bom,
            plannedMaterials: (order.plannedMaterials || []).map((pm) => ({
                ...pm,
                quantity: pm.quantity.toNumber(),
            })),
        }));
    },
);

export const getProductionOrdersList = withTenant(
    async function getProductionOrdersList(
        filters?: ProductionOrdersFilter & {
            page?: number;
            pageSize?: number;
        },
    ) {
        await requireAuth();
        const where = buildProductionOrdersWhere(filters);
        const page =
            filters?.page && filters.page > 0 ? Math.floor(filters.page) : 1;
        const pageSize =
            filters?.pageSize && filters.pageSize > 0
                ? Math.floor(filters.pageSize)
                : PRODUCTION_ORDERS_LIST_DEFAULT_PAGE_SIZE;

        // Select only what src/app/production/orders/page.tsx renders — the
        // shared getProductionOrders() above also feeds MRP/schedule/kiosk
        // pages that need bom.items, plannedMaterials, materialIssues and
        // shifts, which this list view never displays.
        const queryStartedAt = performance.now();
        const [orders, total] = await prisma.$transaction([
            prisma.productionOrder.findMany({
                where,
                select: {
                    id: true,
                    orderNumber: true,
                    status: true,
                    plannedQuantity: true,
                    plannedEnteredQuantity: true,
                    plannedEnteredUnit: true,
                    plannedConversionFactorSnapshot: true,
                    actualQuantity: true,
                    plannedStartDate: true,
                    isMaklon: true,
                    priority: true,
                    machineId: true,
                    bom: {
                        select: {
                            id: true,
                            name: true,
                            category: true,
                            productVariant: {
                                select: {
                                    id: true,
                                    name: true,
                                    skuCode: true,
                                    primaryUnit: true,
                                    salesUnit: true,
                                    conversionFactor: true,
                                    product: {
                                        select: { id: true, name: true },
                                    },
                                },
                            },
                        },
                    },
                    machine: {
                        select: { id: true, code: true },
                    },
                    salesOrder: {
                        select: {
                            id: true,
                            orderNumber: true,
                            customer: {
                                select: { id: true, name: true },
                            },
                        },
                    },
                },
                orderBy: { createdAt: 'desc' },
                take: pageSize,
                skip: (page - 1) * pageSize,
            }),
            prisma.productionOrder.count({ where }),
        ]);

        const durationMs = Math.round(performance.now() - queryStartedAt);
        logger.info('production-orders-list query', {
            module: 'production',
            durationMs,
            page,
            pageSize,
            total,
        });
        // Fire-and-forget — recording the sample must not add latency to
        // this response. Failure here is non-fatal (see plan
        // docs/plan/2026-08-12-spk-list-performance-metrics.md).
        prisma.performanceMetric
            .create({
                data: { route: PRODUCTION_ORDERS_LIST_ROUTE, durationMs },
            })
            .catch((error) =>
                logger.error('Failed to record performance metric', {
                    module: 'production',
                    error,
                }),
            );

        return {
            orders: orders.map((order) => ({
                ...order,
                plannedQuantity: order.plannedQuantity.toNumber(),
                plannedEnteredQuantity:
                    order.plannedEnteredQuantity?.toNumber() ?? null,
                plannedConversionFactorSnapshot:
                    order.plannedConversionFactorSnapshot?.toNumber() ?? null,
                actualQuantity: order.actualQuantity?.toNumber() ?? null,
            })),
            total,
            page,
            pageSize,
        };
    },
);

export const getProductionOrder = withTenant(async function getProductionOrder(
    id: string,
) {
    if (!id) return null;
    await requireAuth();
    const order = await prisma.productionOrder.findUnique({
        where: { id },
        include: {
            customerDestinations: { select: { customer: { select: { id: true, name: true } } } },
            maklonCustomer: { select: { id: true, name: true } },
            bom: {
                include: {
                    productVariant: {
                        include: {
                            qualityCheckParameters: {
                                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                                select: { id: true, name: true, unit: true, minValue: true, maxValue: true, targetValue: true },
                            },
                            product: {
                                select: {
                                    id: true,
                                    name: true,
                                    productType: true,
                                },
                            },
                        },
                    },
                    items: {
                        include: {
                            productVariant: {
                                include: {
                                    product: {
                                        select: {
                                            id: true,
                                            name: true,
                                            productType: true,
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
            machine: true,
            location: true,
            shifts: {
                include: {
                    operator: true,
                    helpers: true,
                },
                orderBy: { startTime: 'asc' },
            },
            materialIssues: {
                include: {
                    productVariant: true,
                    createdBy: { select: { id: true, name: true } },
                },
            },
            scrapRecords: {
                include: {
                    productVariant: true,
                    createdBy: { select: { id: true, name: true } },
                },
            },
            inspections: {
                include: {
                    inspector: { select: { id: true, name: true } },
                    measurements: true,
                },
                orderBy: { inspectedAt: 'desc' },
            },
            executions: {
                include: {
                    outputGroups: { include: { productVariant: { select: { name: true, primaryUnit: true } }, packagingConsumptions: { include: { productVariant: { select: { name: true } }, movement: { select: { packagingOwnerCustomer: { select: { name: true } } } } } } }, orderBy: { position: 'asc' } },
                    operator: true,
                    shift: { include: { operator: true } },
                },
                orderBy: { startTime: 'desc' },
            },
            plannedMaterials: {
                include: {
                    productVariant: {
                        include: {
                            product: true,
                        },
                    },
                },
            },
            childOrders: {
                include: {
                    bom: {
                        include: {
                            productVariant: {
                                select: { id: true, name: true },
                            },
                        },
                    },
                },
            },
            parentOrder: true,
            issues: {
                include: {
                    reportedBy: { select: { id: true, name: true } },
                },
                orderBy: { reportedAt: 'desc' },
            },
            maklonCostItems: {
                orderBy: { createdAt: 'asc' },
            },
            salesOrder: {
                select: {
                    id: true,
                    orderNumber: true,
                    orderType: true,
                    customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            phone: true,
                        },
                    },
                },
            },
            productionRun: {
                select: {
                    id: true,
                    runNumber: true,
                    routeId: true,
                    routeVersionSnapshot: true,
                    status: true,
                    route: { select: { id: true, name: true, version: true } },
                },
            },
            routeStep: {
                select: {
                    id: true,
                    stepCode: true,
                    label: true,
                    sequence: true,
                    allowsPartialHandoff: true,
                    process: { select: { id: true, code: true, name: true } },
                },
            },
            sourceLocation: { select: { id: true, name: true, slug: true } },
            materialConsumptionLocation: {
                select: { id: true, name: true, slug: true },
            },
        },
    });

    if (!order) return null;

    return serializeData(order);
});

export const updateProductionOrder = withTenant(
    async function updateProductionOrder(data: UpdateProductionOrderValues) {
        return safeAction(async () => {
            const result = updateProductionOrderSchema.safeParse(data);
            if (!result.success) {
                throw new BusinessRuleError(result.error.issues[0].message);
            }

            try {
                await requirePlanningRole();

                await ProductionService.updateOrder(result.data);

                revalidatePath(`/production/orders/${result.data.id}`);
                revalidatePath('/production');
                revalidatePath('/production/schedule');
                revalidatePath('/production/machines');
                return null;
            } catch (error) {
                if (isNextControlFlowError(error)) throw error;
                if (error instanceof BusinessRuleError) throw error;
                throw new BusinessRuleError(
                    error instanceof Error
                        ? error.message
                        : 'An unknown error occurred',
                );
            }
        });
    },
);

export const setProductionOrderPackagingMode = withTenant(
    async function setProductionOrderPackagingMode(
        data: SetProductionOrderPackagingModeValues,
    ) {
        return safeAction(async () => {
            const result = setProductionOrderPackagingModeSchema.safeParse(data);
            if (!result.success) {
                throw new BusinessRuleError(result.error.issues[0].message);
            }

            try {
                const session = await requirePlanningRole();

                await ProductionService.setPackagingMode({
                    ...result.data,
                    userId: session.user.id,
                });

                revalidatePath(`/production/orders/${result.data.id}`);
                revalidatePath('/production');
                revalidatePath('/kiosk/jobs');
                return null;
            } catch (error) {
                if (isNextControlFlowError(error)) throw error;
                if (error instanceof BusinessRuleError) throw error;
                throw new BusinessRuleError(
                    error instanceof Error
                        ? error.message
                        : 'An unknown error occurred',
                );
            }
        });
    },
);

export const deleteProductionOrder = withTenant(
    async function deleteProductionOrder(id: string) {
        return safeAction(async () => {
            if (!id) throw new BusinessRuleError('ID Order wajib diisi');

            try {
                await requirePlanningRole();

                await ProductionService.deleteOrder(id);

                revalidatePath('/production');
                return null;
            } catch (error) {
                if (isNextControlFlowError(error)) throw error;
                if (error instanceof BusinessRuleError) throw error;
                throw new BusinessRuleError(
                    error instanceof Error
                        ? error.message
                        : 'An unknown error occurred',
                );
            }
        });
    },
);

export const getProductionOrderStats = withTenant(
    async function getProductionOrderStats() {
        const session = await auth();
        if (!session?.user) {
            return {
                totalOrders: 0,
                activeCount: 0,
                draftCount: 0,
                lateCount: 0,
            };
        }

        const stats = await prisma.productionOrder.groupBy({
            by: ['status'],
            _count: {
                status: true,
            },
        });

        const totalOrders = stats.reduce(
            (acc, curr) => acc + curr._count.status,
            0,
        );

        const activeCount = stats
            .filter((s) => s.status === 'IN_PROGRESS')
            .reduce((acc, curr) => acc + curr._count.status, 0);

        const draftCount = stats
            .filter((s) =>
                ['DRAFT', 'RELEASED', 'WAITING_MATERIAL'].includes(s.status),
            )
            .reduce((acc, curr) => acc + curr._count.status, 0);

        const lateCount = await prisma.productionOrder.count({
            where: {
                status: { in: ['RELEASED', 'IN_PROGRESS'] },
                plannedEndDate: {
                    lt: new Date(),
                },
            },
        });

        return {
            totalOrders,
            activeCount,
            draftCount,
            lateCount,
        };
    },
);