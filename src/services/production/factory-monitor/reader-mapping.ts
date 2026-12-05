import type { Prisma } from '@prisma/client';
import { executionScrapTotal } from '@/lib/production/execution-scrap';
import type { AffalExecutionInput } from './affal-trends';
import type { DowntimeIncidentInput } from './downtime-trends';
import type { OutputExecutionInput } from './output-trends';
import { buildQueueAging } from './queue-aging';
import type { SpkOrderInput } from './spk-performance';
import type { QueueAging } from './types';

type DecimalValue = Prisma.Decimal | number;

interface BomRow {
    category: string;
    productVariant: { primaryUnit: string };
}

export interface ExecutionRow {
    startTime: Date;
    quantityProduced: DecimalValue;
    scrapQuantity: DecimalValue;
    scrapProngkolQty: DecimalValue;
    scrapDaunQty: DecimalValue;
    productionOrder: { bom: BomRow };
}

export type ExecutionInput = OutputExecutionInput & AffalExecutionInput;

export function mapExecutionRows(
    rows: readonly ExecutionRow[],
): ExecutionInput[] {
    return rows.map((row) => ({
        startTime: row.startTime,
        quantityProduced: Number(row.quantityProduced),
        category: row.productionOrder.bom.category,
        unit: row.productionOrder.bom.productVariant.primaryUnit,
        affal: executionScrapTotal(row),
    }));
}

export interface DowntimeRow {
    reason: string;
    startTime: Date;
    endTime: Date | null;
    machine: { code: string; name: string };
}

export function mapDowntimeRows(
    rows: readonly DowntimeRow[],
): DowntimeIncidentInput[] {
    return rows.map((row) => ({
        machineCode: row.machine.code,
        machineName: row.machine.name,
        reason: row.reason,
        startTime: row.startTime,
        endTime: row.endTime,
    }));
}

export interface OrderRow {
    plannedQuantity: DecimalValue;
    actualQuantity: DecimalValue | null;
    plannedEndDate: Date | null;
    actualEndDate: Date | null;
    bom: BomRow;
}

/** Rows without actualEndDate cannot be placed in the range; they are skipped. */
export function mapOrderRows(rows: readonly OrderRow[]): SpkOrderInput[] {
    return rows.flatMap((row) =>
        row.actualEndDate
            ? [
                  {
                      category: row.bom.category,
                      unit: row.bom.productVariant.primaryUnit,
                      plannedQuantity: Number(row.plannedQuantity),
                      actualQuantity:
                          row.actualQuantity === null
                              ? null
                              : Number(row.actualQuantity),
                      plannedEndDate: row.plannedEndDate,
                      actualEndDate: row.actualEndDate,
                  },
              ]
            : [],
    );
}

export interface QueueRows {
    materialOrders: Array<{ orderDate: Date }>;
    purchaseRequests: Array<{ requestDate: Date }>;
    purchaseOrders: Array<{ orderDate: Date }>;
}

export function buildQueueSections(rows: QueueRows, now: Date): QueueAging[] {
    return [
        buildQueueAging(
            'MATERIAL_ORDER',
            'Permintaan Bahan menunggu persetujuan',
            rows.materialOrders.map((row) => ({ since: row.orderDate })),
            now,
        ),
        buildQueueAging(
            'PURCHASE_REQUEST',
            'PR belum jadi PO',
            rows.purchaseRequests.map((row) => ({ since: row.requestDate })),
            now,
        ),
        buildQueueAging(
            'PURCHASE_ORDER',
            'PO menunggu diterima',
            rows.purchaseOrders.map((row) => ({ since: row.orderDate })),
            now,
        ),
    ];
}
