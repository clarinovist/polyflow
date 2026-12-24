import { Prisma, PurchaseInvoiceStatus, ReferenceType } from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { isPeriodOpen } from '@/services/accounting/periods-service';

/** Penghapusan pembayaran supplier; transaksi disediakan pemanggil. */
export async function deleteSupplierPaymentInTransaction(
    tx: Prisma.TransactionClient,
    paymentId: string,
    userId: string,
) {
    const payment = await lockSupplierPayment(tx, paymentId);
    await assertJournalsRemovable(tx, paymentId);

    if (payment.purchaseInvoice) {
        await releaseFromInvoice(tx, payment.purchaseInvoice, payment.amount);
    }
    await removePaymentRecords(tx, paymentId, userId);
}

/** Urutan kunci sama dengan pencatatan pembayaran: invoice dulu, lalu payment. */
async function lockSupplierPayment(
    tx: Prisma.TransactionClient,
    paymentId: string,
) {
    const pointer = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { purchaseInvoiceId: true },
    });
    if (!pointer) throw new NotFoundError('Payment record', paymentId);
    if (pointer.purchaseInvoiceId) {
        await tx.$queryRaw`SELECT id FROM "PurchaseInvoice" WHERE id = ${pointer.purchaseInvoiceId} FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;

    const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { purchaseInvoice: true },
    });
    if (!payment || payment.purchaseInvoiceId !== pointer.purchaseInvoiceId) {
        throw new NotFoundError('Payment record', paymentId);
    }
    if (payment.barterSettlementId) {
        throw new BusinessRuleError(
            'Pembayaran ini merupakan bagian paket barter. Gunakan aksi Batalkan Barter agar seluruh kaki dibatalkan secara atomic.',
            { barterSettlementId: payment.barterSettlementId },
            'BARTER_PAYMENT_DELETE_FORBIDDEN',
        );
    }
    return payment;
}

/** Jurnal yang hilang tidak menghalangi penghapusan. */
async function assertJournalsRemovable(
    tx: Prisma.TransactionClient,
    paymentId: string,
) {
    const journals = await tx.journalEntry.findMany({
        where: {
            referenceId: paymentId,
            referenceType: ReferenceType.PURCHASE_PAYMENT,
        },
        include: {
            lines: {
                include: {
                    bankReconciliationItems: { select: { id: true }, take: 1 },
                },
            },
        },
    });
    for (const journal of journals) {
        if (!(await isPeriodOpen(journal.entryDate, tx))) {
            throw new BusinessRuleError(
                `Cannot delete payment: journal entry ${journal.entryNumber} is in a closed fiscal period`,
            );
        }
        const isReconciled = journal.lines.some(
            (line) => line.reconciledAt || line.bankReconciliationItems.length,
        );
        if (isReconciled) {
            throw new BusinessRuleError(
                'Pembayaran sudah direkonsiliasi. Lepaskan rekonsiliasi terlebih dahulu.',
            );
        }
    }
}

async function releaseFromInvoice(
    tx: Prisma.TransactionClient,
    invoice: {
        id: string;
        paidAmount: Prisma.Decimal;
        totalAmount: Prisma.Decimal;
        dueDate: Date | null;
    },
    amount: Prisma.Decimal,
) {
    const paidAmount = new Prisma.Decimal(invoice.paidAmount).minus(amount);
    if (paidAmount.lt(0)) {
        throw new BusinessRuleError(
            'Saldo pembayaran tidak sesuai. Rekonsiliasi sebelum menghapus.',
            { purchaseInvoiceId: invoice.id },
        );
    }

    const isOverdue =
        paidAmount.lt(invoice.totalAmount) &&
        invoice.dueDate !== null &&
        new Date(invoice.dueDate) < new Date();
    const openStatus = paidAmount.isZero()
        ? PurchaseInvoiceStatus.UNPAID
        : PurchaseInvoiceStatus.PARTIAL;

    await tx.purchaseInvoice.update({
        where: { id: invoice.id },
        data: {
            paidAmount,
            status: isOverdue ? PurchaseInvoiceStatus.OVERDUE : openStatus,
        },
    });
}

async function removePaymentRecords(
    tx: Prisma.TransactionClient,
    paymentId: string,
    userId: string,
) {
    const journalWhere = {
        referenceId: paymentId,
        referenceType: ReferenceType.PURCHASE_PAYMENT,
    };
    await tx.journalLine.deleteMany({ where: { journalEntry: journalWhere } });
    await tx.journalEntry.deleteMany({ where: journalWhere });

    // Item setoran menunjuk Payment lewat paymentId tanpa FK; lepas di transaksi
    // yang sama supaya item bisa diproses ulang.
    await tx.salesRemittanceItem.updateMany({
        where: { paymentId },
        data: { paymentId: null },
    });
    await tx.purchaseRemittanceItem.updateMany({
        where: { paymentId },
        data: { paymentId: null },
    });

    await tx.payment.delete({ where: { id: paymentId } });
    await logActivity({
        userId,
        action: 'DELETE_PAYMENT',
        entityType: 'Payment',
        entityId: paymentId,
        details: `Deleted payment ${paymentId}`,
        tx,
    });
}
