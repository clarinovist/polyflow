import type { PrismaClient } from '@prisma/client';
import {
    PRODUCTION_ALERT_THRESHOLDS_KEY,
    parseProductionAlertThresholds,
    type ProductionAlertThresholds,
} from '@/lib/production/alert-thresholds';
import { buildPurchasingDashboardWaitingReceiptWhere } from '@/services/purchasing/purchasing-dashboard-query';
import type { RangeBounds } from './date-range';

/** Non-voided executions that started inside the range. */
export function loadExecutionRows(db: PrismaClient, range: RangeBounds) {
    return db.productionExecution.findMany({
        where: {
            status: { not: 'VOIDED' },
            startTime: { gte: range.start, lte: range.end },
        },
        select: {
            startTime: true,
            quantityProduced: true,
            scrapQuantity: true,
            scrapProngkolQty: true,
            scrapDaunQty: true,
            productionOrder: {
                select: {
                    bom: {
                        select: {
                            category: true,
                            productVariant: {
                                select: { primaryUnit: true },
                            },
                        },
                    },
                },
            },
        },
    });
}

/** Incidents overlapping the range; open incidents (endTime null) included. */
export function loadDowntimeRows(db: PrismaClient, range: RangeBounds) {
    return db.machineDowntime.findMany({
        where: {
            startTime: { lte: range.end },
            OR: [{ endTime: null }, { endTime: { gt: range.start } }],
        },
        select: {
            reason: true,
            startTime: true,
            endTime: true,
            machine: { select: { code: true, name: true } },
        },
    });
}

/** Current queue (not range based): every item still waiting. */
export async function loadQueueRows(db: PrismaClient) {
    const [materialOrders, purchaseRequests, purchaseOrders] =
        await Promise.all([
            db.materialOrder.findMany({
                where: { status: 'PENDING' },
                select: { orderDate: true },
            }),
            db.purchaseRequest.findMany({
                where: { status: { in: ['OPEN', 'APPROVED'] } },
                select: { requestDate: true },
            }),
            db.purchaseOrder.findMany({
                where: buildPurchasingDashboardWaitingReceiptWhere(),
                select: { orderDate: true },
            }),
        ]);
    return { materialOrders, purchaseRequests, purchaseOrders };
}

/** SPK completed with actualEndDate inside the range. */
export function loadCompletedOrderRows(db: PrismaClient, range: RangeBounds) {
    return db.productionOrder.findMany({
        where: {
            status: 'COMPLETED',
            actualEndDate: { gte: range.start, lte: range.end },
        },
        select: {
            plannedQuantity: true,
            actualQuantity: true,
            plannedEndDate: true,
            actualEndDate: true,
            bom: {
                select: {
                    category: true,
                    productVariant: { select: { primaryUnit: true } },
                },
            },
        },
    });
}

/** PRESENT attendance rows; work dates are stored as UTC midnight. */
export function loadPresentRows(db: PrismaClient, range: RangeBounds) {
    return db.attendanceRecord.findMany({
        where: {
            workDate: {
                gte: new Date(`${range.from}T00:00:00.000Z`),
                lte: new Date(`${range.to}T00:00:00.000Z`),
            },
            status: 'PRESENT',
        },
        select: { workDate: true, employeeId: true },
    });
}

export async function loadAlertThresholds(
    db: PrismaClient,
): Promise<ProductionAlertThresholds> {
    const row = await db.appSetting.findUnique({
        where: { key: PRODUCTION_ALERT_THRESHOLDS_KEY },
        select: { value: true },
    });
    return parseProductionAlertThresholds(row?.value);
}
