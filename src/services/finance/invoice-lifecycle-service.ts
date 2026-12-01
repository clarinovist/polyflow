import { addDays } from 'date-fns';
import { isDeepStrictEqual } from 'node:util';
import { InvoiceStatus, SalesOrderStatus, Prisma } from '@prisma/client';

import { prisma, getTenantDbFromContext } from '@/lib/core/prisma';

function invoiceWriter() {
    const db = getTenantDbFromContext();
    if (!db) throw new BusinessRuleError('Konteks tenant wajib untuk penerbitan/perubahan invoice.');
    return db;
}
import { NotFoundError, BusinessRuleError } from '@/lib/errors/errors';
import {
    CreateInvoiceValues,
    UpdateInvoiceStatusValues,
} from '@/lib/schemas/invoice';
import { logActivity } from '@/lib/tools/audit';
import { getSalesInvoiceSettlementStatus } from '@/lib/finance/sales-return-allocation';

import { AutoJournalService } from './auto-journal-service';
import { captureInvoiceReturnBasis, refreshDraftInvoiceReturnBasis } from './invoice-return-basis-capture';
import { calculatePpn, type PpnMode } from '@/lib/utils/ppn';
import {
    calculateInvoiceRounding,
    invoiceAmountsForPolicy,
} from '@/lib/finance/invoice-rounding';
import { normalizeToBusinessDay, toBusinessDateString } from '@/lib/utils/timezone';

/**
 * Calculate sales invoice total from actual delivered/shipped quantities (not SO ordered qty).
 * Sum of (deliveredQty × unitPrice × discount × PPN) per SO item + shipping from DO.
 * Fallback to so.totalAmount when no shipments exist yet.
 */
export async function calculateSalesInvoiceTotalFromDelivered(
    salesOrderId: string,
    db: Prisma.TransactionClient = prisma,
): Promise<number> {
    const so = await db.salesOrder.findUnique({
        where: { id: salesOrderId },
        select: {
            totalAmount: true,
            shippingCost: true,
            items: {
                select: {
                    productVariantId: true,
                    quantity: true,
                    unitPrice: true,
                    discountPercent: true,
                    taxPercent: true,
                    ppnMode: true,
                    deliveredQty: true,
                },
            },
            deliveryOrders: {
                where: {
                    status: {
                        in: ['SHIPPED', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED'],
                    },
                },
                select: {
                    totalCharge: true,
                    items: {
                        select: {
                            productVariantId: true,
                            quantity: true,
                        },
                    },
                },
            },
        },
    });

    if (!so) return 0;

    // Check if any items have been delivered
    const hasDelivered = so.items.some((item) => {
        const val = item.deliveredQty;
        return (
            (typeof val?.toNumber === 'function'
                ? val.toNumber()
                : Number(val)) > 0
        );
    });
    if (!hasDelivered) {
        const amt = so.totalAmount;
        return (
            (typeof amt?.toNumber === 'function'
                ? amt.toNumber()
                : Number(amt)) ?? 0
        );
    }

    let totalGoods = 0;
    for (const soItem of so.items) {
        const delivered =
            typeof soItem.deliveredQty?.toNumber === 'function'
                ? soItem.deliveredQty.toNumber()
                : Number(soItem.deliveredQty);
        const raw =
            delivered *
            (typeof soItem.unitPrice?.toNumber === 'function'
                ? soItem.unitPrice.toNumber()
                : Number(soItem.unitPrice));
        const discPct =
            typeof soItem.discountPercent?.toNumber === 'function'
                ? soItem.discountPercent.toNumber()
                : Number(soItem.discountPercent) || 0;
        const discount = raw * (discPct / 100);
        const afterDiscount = raw - discount;
        const taxPct =
            typeof soItem.taxPercent?.toNumber === 'function'
                ? soItem.taxPercent.toNumber()
                : Number(soItem.taxPercent) || 0;
        const ppnRes = calculatePpn(
            afterDiscount,
            taxPct,
            soItem.ppnMode as PpnMode,
        );
        totalGoods += ppnRes.total;
    }

    // Shipping from DO totalCharge sum (actual shipped) or SO shippingCost fallback
    let shipping = 0;
    if (so.deliveryOrders.length > 0) {
        for (const doRecord of so.deliveryOrders) {
            const charge = doRecord.totalCharge;
            shipping +=
                (typeof charge?.toNumber === 'function'
                    ? charge.toNumber()
                    : Number(charge)) ?? 0;
        }
    } else {
        const shipCost = so.shippingCost;
        shipping =
            (typeof shipCost?.toNumber === 'function'
                ? shipCost.toNumber()
                : Number(shipCost)) ?? 0;
    }

    return Math.round((totalGoods + shipping) * 100) / 100;
}

const ROMAN_MONTHS = [
    'I',
    'II',
    'III',
    'IV',
    'V',
    'VI',
    'VII',
    'VIII',
    'IX',
    'X',
    'XI',
    'XII',
];

function monthToRoman(month: number): string {
    return ROMAN_MONTHS[month - 1];
}

export async function generateInvoiceNumber(refDate?: Date): Promise<string> {
    // Nomor mengikuti bulan dokumen (mendukung backdate koreksi, mis. .../IX/2026).
    const ref = refDate ?? new Date();
    const refYear = Number(toBusinessDateString(ref).slice(0, 4));
    const refMonth = Number(toBusinessDateString(ref).slice(5, 7));
    const suffix = `/INV/${monthToRoman(refMonth)}/${refYear}`;

    // Max sequence, bukan latest createdAt — nomor dari sumber luar (backfill
    // OB, import) bisa punya createdAt terbaru dengan seq kecil dan bikin
    // generator menghasilkan nomor yang sudah terpakai (P2002, lihat plan
    // docs/plan/2026-08-31-fix-invoice-number-collision.md).
    const existing = await prisma.invoice.findMany({
        where: { invoiceNumber: { endsWith: suffix } },
        select: { invoiceNumber: true },
    });

    let maxSequence = 0;
    for (const row of existing) {
        const seq = parseInt(row.invoiceNumber.split('/')[0]);
        if (!isNaN(seq) && seq > maxSequence) {
            maxSequence = seq;
        }
    }

    return `${maxSequence + 1}${suffix}`;
}

const INVOICE_NUMBER_MAX_ATTEMPTS = 3;

/**
 * Create invoice dengan retry khusus P2002 pada `invoiceNumber` (race dua
 * pembuatan bersamaan). Error lain langsung dilempar.
 */
export async function createInvoiceWithNumberRetry<T>(
    create: (invoiceNumber: string) => Promise<T>,
    refDate?: Date,
): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < INVOICE_NUMBER_MAX_ATTEMPTS; attempt++) {
        const invoiceNumber = await generateInvoiceNumber(refDate);
        try {
            return await create(invoiceNumber);
        } catch (error) {
            lastError = error;
            const isDuplicateInvoiceNumber =
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002' &&
                Array.isArray(error.meta?.target) &&
                (error.meta?.target as string[]).includes('invoiceNumber');
            if (!isDuplicateInvoiceNumber) throw error;
        }
    }
    throw lastError;
}

/** Invoice, rounded receivable, journal and audit must commit together. */
async function persistNewInvoice(
    tx: Prisma.TransactionClient,
    data: Prisma.InvoiceUncheckedCreateInput,
    userId: string,
    action: string,
    details: string,
) {
    const invoice = await tx.invoice.create({ data });
    await AutoJournalService.handleSalesInvoiceCreated(invoice.id, { tx });
    await captureInvoiceReturnBasis(tx, invoice.id);
    await logActivity({
        userId,
        action,
        entityType: 'Invoice',
        entityId: invoice.id,
        details,
        tx,
    });
    return invoice;
}

export async function createInvoice(data: CreateInvoiceValues, userId: string) {
    const { salesOrderId, dueDate, termOfPaymentDays, notes } = data;
    // Manual/API callers may send UTC midnight (e.g. `new Date('2026-11-04')`).
    // Store the WIB business day like auto-generated drafts, so print/report
    // formatters never shift the invoice one day.
    const invoiceDate = normalizeToBusinessDay(data.invoiceDate);

    const finalDueDate =
        dueDate || addDays(invoiceDate, termOfPaymentDays || 0);

    const salesOrder = await prisma.salesOrder.findUnique({
        where: { id: salesOrderId },
        select: {
            id: true,
            totalAmount: true,
            orderNumber: true,
            customerId: true,
            status: true,
        },
    });

    if (!salesOrder) {
        throw new NotFoundError('Sales Order', salesOrderId);
    }

    // ── Status gate: block invoicing for quotation/draft/cancelled ──
    const nonInvoicableStatuses: SalesOrderStatus[] = [
        SalesOrderStatus.QUOTATION,
        SalesOrderStatus.QUOTATION_SENT,
        SalesOrderStatus.QUOTATION_REJECTED,
        SalesOrderStatus.QUOTATION_EXPIRED,
        SalesOrderStatus.DRAFT,
        SalesOrderStatus.CANCELLED,
    ];
    if (nonInvoicableStatuses.includes(salesOrder.status)) {
        throw new BusinessRuleError(
            `Tidak bisa membuat invoice untuk SO status ${salesOrder.status}.`,
            { salesOrderId, status: salesOrder.status },
        );
    }

    if (!salesOrder.totalAmount) {
        throw new BusinessRuleError('Sales Order tidak memiliki total amount', {
            salesOrderId,
        });
    }

    if (!salesOrder.customerId) {
        throw new BusinessRuleError(
            'Tidak dapat membuat invoice untuk Sales Order tanpa customer. Lengkapi data customer terlebih dahulu, atau gunakan Production Order untuk pembuatan stok internal.',
            { salesOrderId },
        );
    }

    return createInvoiceWithNumberRetry((num) =>
        invoiceWriter().$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId} FOR UPDATE`;
            await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "salesOrderId" = ${salesOrderId} ORDER BY id FOR UPDATE`;
            const freshOrder = await tx.salesOrder.findUnique({
                where: { id: salesOrderId },
                select: { status: true, customerId: true },
            });
            if (
                !freshOrder?.customerId ||
                nonInvoicableStatuses.includes(freshOrder.status)
            ) {
                throw new BusinessRuleError(
                    'SO berubah atau tidak dapat ditagihkan. Muat ulang.',
                );
            }
            const existing = await tx.invoice.findMany({
                where: { salesOrderId, status: { not: 'CANCELLED' } },
                include: { _count: { select: { priceAdjustments: { where: { status: 'POSTED' } } } } },
            });
            if (existing.some(invoice => Number(invoice.priceAdjustmentAmount ?? 0) !== 0 || (invoice._count?.priceAdjustments ?? 0) > 0)) throw new BusinessRuleError('SO memiliki penyesuaian harga invoice aktif. Periksa Finance sebelum menerbitkan invoice tambahan agar selisih tidak ditagihkan dua kali.');
            if (existing.some(invoice => invoice.status === 'DRAFT')) throw new BusinessRuleError('Selesaikan invoice draft yang ada sebelum menerbitkan invoice baru.');
            const { buildInvoiceSnapshot } =
                await import('./invoice-snapshot-service');
            const snapshot = await buildInvoiceSnapshot(
                tx,
                salesOrderId,
                existing,
            );
            const calculatedTotal = Number(snapshot.commercialTotal);
            if (calculatedTotal <= 0)
                throw new BusinessRuleError(
                    'Tidak ada nilai barang/ongkir yang belum ditagihkan.',
                );
            const amounts = calculateInvoiceRounding(calculatedTotal);
            return persistNewInvoice(
                tx,
                {
                    invoiceNumber: num,
                    salesOrderId,
                    invoiceDate,
                    dueDate: finalDueDate,
                    termOfPaymentDays: termOfPaymentDays || 0,
                    ...amounts,
                    paidAmount: 0,
                    status: InvoiceStatus.UNPAID,
                    notes,
                    commercialSnapshot: snapshot,
                },
                userId,
                'CREATE_INVOICE',
                `Invoice ${num} created for Order ${salesOrder.orderNumber} (base: ${calculatedTotal}, rounding: ${amounts.roundingAmount}, total: ${amounts.totalAmount})`,
            );
        }),
    );
}

export async function updateInvoiceStatus(
    data: UpdateInvoiceStatusValues,
    userId: string,
    tx?: Prisma.TransactionClient,
): Promise<void> {
    if (!tx)
        return invoiceWriter().$transaction((db) =>
            updateInvoiceStatus(data, userId, db),
        );
    const {
        lockSalesInvoice,
        postSalesInvoiceJournal,
        requireOpenJournalPeriod,
        RECOGNIZED_INVOICE_STATUSES,
    } = await import('./sales-recognition-service');
    const { id, status, paidAmount } = data;
    const invoice = await lockSalesInvoice(tx, id);
    if (Number(invoice.creditedAmount ?? 0) > 0 || Number(invoice.priceAdjustmentAmount ?? 0) !== 0) {
        if (status === 'CANCELLED' || status === 'DRAFT' || paidAmount !== undefined || status !== getSalesInvoiceSettlementStatus(invoice)) {
            throw new BusinessRuleError('Invoice dengan kredit retur harus dikoreksi melalui transaksi sumber, bukan override status/pembayaran.');
        }
    }
    if (
        invoice.status === 'DRAFT' &&
        invoice.salesOrder.entrySource === 'EMERGENCY_DISPATCH' &&
        (RECOGNIZED_INVOICE_STATUSES as readonly string[]).includes(status)
    ) {
        throw new BusinessRuleError(
            'Invoice masih DRAFT. Finance harus approve terlebih dahulu sebelum bisa dibayar.',
            {
                invoiceId: id,
                currentStatus: invoice.status,
                targetStatus: status,
            },
            'INVOICE_DRAFT',
        );
    }
    if (status === 'DRAFT' && invoice.status !== 'DRAFT') {
        throw new BusinessRuleError(
            'Invoice yang sudah dikonfirmasi tidak dapat dikembalikan ke DRAFT.',
            { invoiceId: id },
            'INVALID_STATUS_TRANSITION',
        );
    }
    // This endpoint changes recognition/status, not the payment ledger. Never
    // turn a status selection into a cash receipt or silently repair legacy data.
    if (paidAmount !== undefined) {
        throw new BusinessRuleError(
            'Nominal pembayaran tidak dapat diubah melalui status invoice. Gunakan transaksi pembayaran atau koreksi pembayaran yang terverifikasi.',
        );
    }
    const payments = await tx.payment.aggregate({
        where: { invoiceId: id },
        _sum: { amount: true },
    });
    const paymentTotal = payments._sum.amount ?? new Prisma.Decimal(0);
    if (!paymentTotal.equals(invoice.paidAmount)) {
        throw new BusinessRuleError(
            'Saldo pembayaran invoice tidak cocok dengan rincian pembayaran. Perlu rekonsiliasi Finance; status dan saldo belum diubah.',
        );
    }
    if (status === 'CANCELLED' || status === 'DRAFT') {
        if (!paymentTotal.isZero()) {
            throw new BusinessRuleError(
                'Invoice memiliki pembayaran. Koreksi transaksi pembayaran terlebih dahulu sebelum membatalkan invoice.',
            );
        }
    } else {
        const expectedStatus = getSalesInvoiceSettlementStatus(invoice);
        // Confirmation is a recognition step. The overdue scheduler can apply
        // the date label afterwards; it must not block an old unpaid draft.
        const confirmingUnpaidDraft =
            invoice.status === 'DRAFT' && status === 'UNPAID' &&
            expectedStatus === 'OVERDUE' && paymentTotal.isZero() &&
            invoice.creditedAmount.isZero();
        if (status !== expectedStatus && !confirmingUnpaidDraft) {
            throw new BusinessRuleError(
                'Status invoice harus mengikuti saldo pembayaran, kredit retur, dan jatuh tempo. Gunakan transaksi sumber, bukan mengubah status pelunasan secara manual.',
            );
        }
    }
    await tx.invoice.update({
        where: { id },
        data: { status },
    });
    if ((RECOGNIZED_INVOICE_STATUSES as readonly string[]).includes(status)) {
        await postSalesInvoiceJournal(tx, id, userId);
    } else if (status === 'CANCELLED') {
        const journals = await tx.journalEntry.findMany({
            where: {
                referenceId: id,
                referenceType: 'SALES_INVOICE',
                status: { not: 'VOIDED' },
            },
            select: { entryDate: true },
        });
        for (const journal of journals)
            await requireOpenJournalPeriod(tx, journal.entryDate);
        await tx.journalEntry.updateMany({
            where: {
                referenceId: id,
                referenceType: 'SALES_INVOICE',
                status: { not: 'VOIDED' },
            },
            data: { status: 'VOIDED' },
        });
    }
    await logActivity({
        userId,
        action: 'UPDATE_INVOICE',
        entityType: 'Invoice',
        entityId: id,
        details: `Invoice ${invoice.invoiceNumber} status updated to ${status}`,
        fromStatus: invoice.status,
        toStatus: status,
        tx,
    });
}

export async function createDraftInvoiceFromOrder(
    salesOrderId: string,
    userId: string,
    opts?: { invoiceDate?: Date },
) {
    const salesOrder = await prisma.salesOrder.findUnique({
        where: { id: salesOrderId },
        select: {
            id: true,
            totalAmount: true,
            orderNumber: true,
            customerId: true,
            customer: { select: { paymentTermDays: true } },
        },
    });

    if (!salesOrder || !salesOrder.totalAmount || !salesOrder.customerId) {
        return;
    }

    const draftInvoiceDate = opts?.invoiceDate ?? new Date();
    return createInvoiceWithNumberRetry(
        (num) =>
            invoiceWriter().$transaction(async (tx) => {
            // Serialize draft/supplementary generation and lock invoices against payment/approval.
            await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId} FOR UPDATE`;
            const freshOrder = await tx.salesOrder.findUnique({
                where: { id: salesOrderId },
                select: { status: true, customerId: true },
            });
            if (
                !freshOrder?.customerId ||
                [
                    'DRAFT',
                    'CANCELLED',
                    'QUOTATION',
                    'QUOTATION_SENT',
                    'QUOTATION_REJECTED',
                    'QUOTATION_EXPIRED',
                ].includes(freshOrder.status)
            ) {
                throw new BusinessRuleError(
                    'SO berubah atau tidak dapat ditagihkan. Muat ulang.',
                );
            }
            await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "salesOrderId" = ${salesOrderId} ORDER BY id FOR UPDATE`;
            const invoices = await tx.invoice.findMany({
                where: { salesOrderId, status: { not: 'CANCELLED' } },
                orderBy: { createdAt: 'asc' },
                include: { _count: { select: { priceAdjustments: { where: { status: 'POSTED' } } } } },
            });
            if (invoices.some(invoice => Number(invoice.priceAdjustmentAmount ?? 0) !== 0 || (invoice._count?.priceAdjustments ?? 0) > 0)) throw new BusinessRuleError('SO memiliki penyesuaian harga invoice aktif. Periksa Finance sebelum menerbitkan invoice tambahan agar selisih tidak ditagihkan dua kali.');
            const draft = invoices.find(
                (invoice) => invoice.status === 'DRAFT',
            );
            const { buildInvoiceSnapshot } =
                await import('./invoice-snapshot-service');
            const snapshot = await buildInvoiceSnapshot(
                tx,
                salesOrderId,
                invoices,
                draft?.id,
            );
            const remaining = Number(snapshot.commercialTotal);

            if (draft) {
                if (remaining <= 0)
                    throw new BusinessRuleError(
                        'Draft tidak lagi memiliki nilai tagihan. Batalkan draft melalui Finance sebelum melanjutkan.',
                    );
                const amounts = invoiceAmountsForPolicy(
                    remaining,
                    draft.roundingAmount,
                );
                const changed =
                    !isDeepStrictEqual(draft.commercialSnapshot, snapshot) ||
                    !new Prisma.Decimal(draft.totalAmount.toNumber()).eq(
                        amounts.totalAmount,
                    ) ||
                    ('roundingAmount' in amounts &&
                        Number(draft.roundingAmount) !==
                            amounts.roundingAmount);
                if (!changed) {
                    // Composition may change while total stays equal; refresh issuance evidence too.
                    if (draft.roundingAmount != null) await refreshDraftInvoiceReturnBasis(tx, draft.id);
                    return draft;
                }
                const updated = await tx.invoice.update({
                    where: { id: draft.id },
                    data: { ...amounts, commercialSnapshot: snapshot },
                });
                if (remaining > 0) {
                    await AutoJournalService.handleSalesInvoiceCreated(
                        draft.id,
                        { tx, refreshDraft: true },
                    );
                    await refreshDraftInvoiceReturnBasis(tx, draft.id);
                }
                await logActivity({
                    userId,
                    action: 'SYNC_INVOICE_FROM_DELIVERED',
                    entityType: 'Invoice',
                    entityId: draft.id,
                    details: `Invoice ${draft.invoiceNumber} total updated from ${draft.totalAmount} to ${amounts.totalAmount} (base: ${remaining})`,
                    tx,
                });
                return updated;
            }
            if (remaining <= 0) return invoices[0];

            const amounts = calculateInvoiceRounding(remaining);
            const termOfPaymentDays =
                salesOrder.customer?.paymentTermDays ?? 30;
            const invoiceDate = draftInvoiceDate;
            const supplementary = invoices.length > 0;
            return persistNewInvoice(
                tx,
                {
                    invoiceNumber: num,
                    salesOrderId,
                    invoiceDate,
                    dueDate: addDays(invoiceDate, termOfPaymentDays),
                    termOfPaymentDays,
                    ...amounts,
                    paidAmount: 0,
                    status: InvoiceStatus.DRAFT,
                    commercialSnapshot: snapshot,
                    notes: supplementary
                        ? `Suplementer: tambahan kirim — SO ${salesOrder.orderNumber}`
                        : `System generated draft invoice for Order ${salesOrder.orderNumber} (based on delivered quantities)`,
                },
                userId,
                supplementary
                    ? 'CREATE_SUPPLEMENTARY_INVOICE'
                    : 'AUTO_GENERATE_INVOICE',
                `Invoice ${num} for Order ${salesOrder.orderNumber} (base: ${remaining}, rounding: ${amounts.roundingAmount}, total: ${amounts.totalAmount})`,
            );
        }),
        draftInvoiceDate,
    );
}


function invoiceMonthSuffix(date: Date): string {
    const day = toBusinessDateString(date);
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    return `/INV/${monthToRoman(month)}/${year}`;
}

async function nextInvoiceNumberForDate(
    tx: Prisma.TransactionClient,
    date: Date,
): Promise<string> {
    const suffix = invoiceMonthSuffix(date);
    const rows = await tx.invoice.findMany({
        where: { invoiceNumber: { endsWith: suffix } },
        select: { invoiceNumber: true },
    });
    const maxSequence = rows.reduce((max, row) => {
        const sequence = Number.parseInt(row.invoiceNumber.split('/')[0], 10);
        return Number.isFinite(sequence) ? Math.max(max, sequence) : max;
    }, 0);
    return `${maxSequence + 1}${suffix}`;
}

export async function updateDraftSalesInvoiceDate(
    id: string,
    data: {
        invoiceDate: Date;
        expectedInvoiceDate: Date;
        expectedInvoiceNumber: string;
        reason: string;
    },
    userId: string,
) {
    const targetDate = normalizeToBusinessDay(data.invoiceDate);
    if (toBusinessDateString(targetDate) > toBusinessDateString(new Date())) {
        throw new BusinessRuleError(
            'Tanggal invoice tidak boleh melebihi hari ini.',
        );
    }
    const reason = data.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
        throw new BusinessRuleError(
            'Alasan perubahan wajib 5 sampai 500 karakter.',
        );
    }

    return invoiceWriter().$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id} FOR UPDATE`;
            const invoice = await tx.invoice.findUnique({
                where: { id },
                include: {
                    payments: { select: { id: true } },
                    priceAdjustments: { select: { id: true } },
                    returnAllocations: { select: { id: true } },
                    customerCreditApplications: { select: { id: true } },
                    barterSettlements: { select: { id: true } },
                    remittanceItems: { select: { id: true } },
                    dateCorrection: { select: { id: true } },
                },
            });
            if (!invoice) throw new NotFoundError('Invoice', id);
            if (invoice.status !== InvoiceStatus.DRAFT) {
                throw new BusinessRuleError(
                    'Tanggal invoice hanya dapat diubah saat invoice masih DRAFT.',
                );
            }
            if (
                invoice.payments.length ||
                invoice.priceAdjustments.length ||
                invoice.returnAllocations.length ||
                invoice.customerCreditApplications.length ||
                invoice.barterSettlements.length ||
                invoice.remittanceItems.length ||
                invoice.dateCorrection ||
                !invoice.paidAmount.isZero() ||
                !invoice.creditedAmount.isZero() ||
                !invoice.priceAdjustmentAmount.isZero()
            ) {
                throw new BusinessRuleError(
                    'Invoice memiliki transaksi turunan dan tanggalnya tidak dapat diubah.',
                );
            }
            if (
                invoice.invoiceNumber !== data.expectedInvoiceNumber ||
                toBusinessDateString(invoice.invoiceDate) !==
                    toBusinessDateString(data.expectedInvoiceDate)
            ) {
                throw new BusinessRuleError(
                    'Invoice telah berubah. Muat ulang sebelum mencoba lagi.',
                );
            }

            const { requireOpenJournalPeriod } =
                await import('./sales-recognition-service');
            await requireOpenJournalPeriod(tx, targetDate);
            await tx.$queryRaw`SELECT id FROM "JournalEntry" WHERE "referenceType" = 'SALES_INVOICE' AND "referenceId" = ${id} AND status <> 'VOIDED' FOR UPDATE`;
            const journals = await tx.journalEntry.findMany({
                where: {
                    referenceType: 'SALES_INVOICE',
                    referenceId: id,
                    status: { not: 'VOIDED' },
                },
                select: { id: true, status: true, entryDate: true },
            });
            if (journals.length !== 1 || journals[0].status !== 'DRAFT') {
                throw new BusinessRuleError(
                    'Invoice harus memiliki tepat satu jurnal DRAFT sebelum tanggal dapat diubah.',
                );
            }

            const oldDate = invoice.invoiceDate;
            const oldDueDate = invoice.dueDate;
            const targetDueDate = addDays(
                targetDate,
                invoice.termOfPaymentDays,
            );
            const sameMonth =
                invoiceMonthSuffix(oldDate) === invoiceMonthSuffix(targetDate);
            const newInvoiceNumber = sameMonth
                ? invoice.invoiceNumber
                : await nextInvoiceNumberForDate(tx, targetDate);

            const updated = await tx.invoice.update({
                where: { id, status: InvoiceStatus.DRAFT },
                data: {
                    invoiceDate: targetDate,
                    dueDate: targetDueDate,
                    invoiceNumber: newInvoiceNumber,
                },
            });
            await tx.journalEntry.update({
                where: { id: journals[0].id },
                data: {
                    entryDate: targetDate,
                    reference: newInvoiceNumber,
                    description: `Sales Invoice #${newInvoiceNumber}`,
                },
            });
            await logActivity({
                userId,
                action: 'UPDATE_DRAFT_SALES_INVOICE_DATE',
                entityType: 'Invoice',
                entityId: id,
                details: `Tanggal invoice draft diubah dari ${toBusinessDateString(oldDate)} menjadi ${toBusinessDateString(targetDate)}. Alasan: ${reason}`,
                changes: {
                    invoiceDate: {
                        from: toBusinessDateString(oldDate),
                        to: toBusinessDateString(targetDate),
                    },
                    invoiceNumber: {
                        from: invoice.invoiceNumber,
                        to: newInvoiceNumber,
                    },
                    dueDate: {
                        from: oldDueDate
                            ? toBusinessDateString(oldDueDate)
                            : null,
                        to: toBusinessDateString(targetDueDate),
                    },
                    journalEntryDate: {
                        from: toBusinessDateString(journals[0].entryDate),
                        to: toBusinessDateString(targetDate),
                    },
                    reason,
                },
                tx,
            });
            return updated;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
}

export async function updateSalesInvoiceDueDate(
    id: string,
    data: { dueDate?: Date; termOfPaymentDays?: number },
    userId: string,
) {
    return invoiceWriter().$transaction(async (tx) => {
        const existing = await tx.invoice.findUnique({ where: { id } });
        if (!existing) throw new NotFoundError('Invoice', id);

        if (
            existing.status === InvoiceStatus.PAID ||
            existing.status === InvoiceStatus.CANCELLED
        ) {
            throw new BusinessRuleError(
                'Tidak dapat mengubah tanggal jatuh tempo invoice yang sudah LUNAS atau DIBATALKAN',
            );
        }

        const term = data.termOfPaymentDays ?? existing.termOfPaymentDays;
        const finalDueDate = data.dueDate ?? addDays(existing.invoiceDate, term);

        const updated = await tx.invoice.update({
            where: { id },
            data: {
                dueDate: finalDueDate,
                ...(data.termOfPaymentDays != null && {
                    termOfPaymentDays: data.termOfPaymentDays,
                }),
            },
        });

        await logActivity({
            userId,
            action: 'UPDATE_SALES_INVOICE_DUE_DATE',
            entityType: 'Invoice',
            entityId: id,
            details: `Due date changed to ${finalDueDate.toISOString()} term ${updated.termOfPaymentDays} days`,
            tx,
        });

        return updated;
    });
}
