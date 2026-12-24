import { salesTransactionClient } from './transaction-client';
/**
 * Sync Sales Order shipping cost from Delivery Order charges.
 * Computes Σ totalCharge of billable DOs → SO.shippingCost; SO.totalAmount stays the
 * ordered goods value + shipping, however much has been delivered.
 * NOTE: Invoicing is source-of-truth for billed amount (delivered-based), so a DRAFT
 * invoice is NOT overwritten once deliveredQty > 0 (invoice-lifecycle owns the calc).
 */

import { prisma } from '@/lib/core/prisma';
import { Prisma } from '@prisma/client';
import {
    isBillableDeliveryStatus,
    sumBillableCharges,
} from '@/lib/sales/delivery-pricing';
import { logActivity } from '@/lib/tools/audit';
import { calculateInvoiceRounding } from '@/lib/finance/invoice-rounding';
import { AutoJournalService } from '@/services/finance/auto-journal-service';
import { BusinessRuleError } from '@/lib/errors/errors';

const LOCKED_INVOICE_STATUSES = [
    'UNPAID',
    'PARTIAL',
    'PAID',
    'OVERDUE',
] as const;

export type ShippingSyncResult = {
    shippingCost: number;
    goodsSubtotal: number;
    totalAmount: number;
    synced: boolean;
    reason: 'OK' | 'INVOICE_LOCKED' | 'SO_CANCELLED' | 'NO_CHANGE';
    invoiceUpdated: boolean;
    billableDeliveryCount: number;
    /** Dasar tagihan: DELIVERED bila sudah ada barang terkirim. */
    goodsBasis: 'ORDERED' | 'DELIVERED';
};

/**
 * Recompute SO.shippingCost and SO.totalAmount from sum of DO.totalCharge.
 *
 * Rules:
 * - Sum totalCharge of all DOs with status != CANCELLED (or SHIPPED/DELIVERED for invoice)
 * - goodsSubtotal = SO.totalAmount - old shipping (ordered goods), also after partial delivery
 * - If any invoice is UNPAID/PARTIAL/PAID/OVERDUE → block sync (return INVOICE_LOCKED)
 * - If DRAFT invoices exist AND goods basis is ORDERED (no delivery yet): update their totalAmount too
 *   If delivered basis: do NOT overwrite DRAFT invoice (invoice-lifecycle is source of truth)
 */
export async function syncSalesOrderShippingFromDeliveries(
    salesOrderId: string,
    opts?: { tx?: Prisma.TransactionClient; userId?: string | null },
): Promise<ShippingSyncResult> {
    const db = opts?.tx ?? prisma;

    const so = await db.salesOrder.findUniqueOrThrow({
        where: { id: salesOrderId },
        select: {
            id: true,
            status: true,
            totalAmount: true,
            shippingCost: true,
            orderNumber: true,
        },
    });

    if (so.status === 'CANCELLED') {
        return {
            shippingCost: 0,
            goodsSubtotal:
                Number(so.totalAmount) - Number(so.shippingCost ?? 0),
            totalAmount: Number(so.totalAmount),
            synced: false,
            reason: 'SO_CANCELLED',
            invoiceUpdated: false,
            billableDeliveryCount: 0,
            goodsBasis: 'ORDERED',
        };
    }

    const dos = await db.deliveryOrder.findMany({
        where: { salesOrderId },
        select: { status: true, totalCharge: true },
    });

    const billableDeliveries = dos.map((d) => ({
        status: d.status,
        totalCharge: d.totalCharge != null ? Number(d.totalCharge) : null,
    }));
    const shippingCost = sumBillableCharges(billableDeliveries);
    const billableCount = billableDeliveries.filter((d) =>
        isBillableDeliveryStatus(d.status),
    ).length;

    const oldShipping = so.shippingCost != null ? Number(so.shippingCost) : 0;

    // Total SO selalu nilai pesanan; pengiriman parsial tidak mengecilkannya.
    const goodsSubtotal = Number(so.totalAmount) - oldShipping;
    const deliveredItemCount = await db.salesOrderItem.count({
        where: { salesOrderId, deliveredQty: { gt: 0 } },
    });
    const goodsBasis: ShippingSyncResult['goodsBasis'] =
        deliveredItemCount > 0 ? 'DELIVERED' : 'ORDERED';

    const totalAmount = goodsSubtotal + shippingCost;

    // Check invoices
    const invoices = await db.invoice.findMany({
        where: { salesOrderId, status: { not: 'CANCELLED' } },
        select: {
            id: true,
            status: true,
            roundingAmount: true,
            commercialSnapshot: true,
        },
    });

    const hasLocked = invoices.some((i) =>
        (LOCKED_INVOICE_STATUSES as readonly string[]).includes(i.status),
    );
    if (hasLocked) {
        return {
            shippingCost,
            goodsSubtotal,
            totalAmount,
            synced: false,
            reason: 'INVOICE_LOCKED',
            invoiceUpdated: false,
            billableDeliveryCount: billableCount,
            goodsBasis,
        };
    }

    // Rounded invoices require SO totals, invoice, replacement GL and audit to be atomic.
    const needsTransaction =
        goodsBasis === 'ORDERED' &&
        invoices.some(
            (i) => i.roundingAmount != null || i.commercialSnapshot != null,
        );
    const persist = async (writer: Prisma.TransactionClient) => {
        if (needsTransaction) {
            await writer.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId} FOR UPDATE`;
        }
        await writer.salesOrder.update({
            where: { id: salesOrderId },
            data: {
                shippingCost: shippingCost > 0 ? shippingCost : null,
                totalAmount,
            },
        });

        // Update DRAFT invoices ONLY when goodsBasis is ORDERED (no delivery yet).
        // When DELIVERED, invoice-lifecycle-service is source of truth; do not overwrite.
        let invoiceUpdated = false;
        if (goodsBasis === 'ORDERED') {
            for (const inv of invoices.filter((i) => i.status === 'DRAFT')) {
                if (
                    inv.roundingAmount != null ||
                    inv.commercialSnapshot != null
                ) {
                    const sync = async (tx: Prisma.TransactionClient) => {
                        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${inv.id} FOR UPDATE`;
                        const current = await tx.invoice.findUniqueOrThrow({
                            where: { id: inv.id },
                        });
                        if (current.status !== 'DRAFT') {
                            throw new BusinessRuleError(
                                'Invoice sudah dikonfirmasi. Muat ulang sebelum mengubah ongkir.',
                            );
                        }
                        const { buildInvoiceSnapshot } =
                            await import('@/services/finance/invoice-snapshot-service');
                        const allInvoices = await tx.invoice.findMany({
                            where: {
                                salesOrderId,
                                status: { not: 'CANCELLED' },
                            },
                        });
                        const snapshot = await buildInvoiceSnapshot(
                            tx,
                            salesOrderId,
                            allInvoices,
                            inv.id,
                        );
                        const amounts =
                            current.roundingAmount != null
                                ? calculateInvoiceRounding(
                                      Number(snapshot.commercialTotal),
                                  )
                                : {
                                      totalAmount: Number(
                                          snapshot.commercialTotal,
                                      ),
                                  };
                        await tx.invoice.update({
                            where: { id: inv.id },
                            data: { ...amounts, commercialSnapshot: snapshot },
                        });
                        await AutoJournalService.handleSalesInvoiceCreated(
                            inv.id,
                            { tx, refreshDraft: true },
                        );
                        const { refreshDraftInvoiceReturnBasis } =
                            await import('@/services/finance/invoice-return-basis-capture');
                        await refreshDraftInvoiceReturnBasis(tx, inv.id);
                        await logActivity({
                            userId: opts?.userId ?? 'system',
                            action: 'SYNC_INVOICE_SHIPPING',
                            entityType: 'Invoice',
                            entityId: inv.id,
                            details: `Invoice total=${amounts.totalAmount}, rounding=${'roundingAmount' in amounts ? amounts.roundingAmount : 'legacy'}`,
                            tx,
                        });
                    };
                    await sync(writer);
                } else {
                    await writer.invoice.update({
                        where: { id: inv.id },
                        data: { totalAmount },
                    });
                }
                invoiceUpdated = true;
            }
        }

        if (opts?.userId) {
            await logActivity({
                userId: opts.userId,
                action: 'SYNC_SHIPPING_FROM_DELIVERIES',
                entityType: 'SalesOrder',
                entityId: salesOrderId,
                details: `shippingCost=${shippingCost} totalAmount=${totalAmount} goodsBasis=${goodsBasis}`,
                ...(needsTransaction && { tx: writer }),
            });
        }
        return invoiceUpdated;
    };
    const invoiceUpdated =
        needsTransaction && !opts?.tx
            ? await salesTransactionClient().$transaction(persist)
            : await persist(db);

    return {
        shippingCost,
        goodsSubtotal,
        totalAmount,
        synced: true,
        reason: 'OK',
        invoiceUpdated,
        billableDeliveryCount: billableCount,
        goodsBasis,
    };
}
