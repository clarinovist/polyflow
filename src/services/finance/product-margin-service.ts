import { prisma } from '@/lib/core/prisma';
import { wibRangeBounds } from '@/lib/utils/timezone';
import { nonClosingJournalFilter } from '@/services/accounting/closing-reference-filter';
import { getIncomeStatement } from '@/services/accounting/reports-service';
import { readInvoiceSnapshot } from '@/lib/finance/invoice-snapshot';
import {
    buildProductMargin,
    classifyPnlAccount,
    incomeStatementAmount,
    type InvoiceItemBasis,
    type MarginJournalLine,
    type ProductMarginResult,
    type VariantInfo,
} from '@/lib/finance/product-margin';

/** Below this absolute difference (Rp) the report counts as tied to Laba Rugi. */
const RECONCILIATION_TOLERANCE = 1;

export interface ProductMarginReport extends ProductMarginResult {
    startDate: Date;
    endDate: Date;
    reconciliation: {
        incomeStatementRevenue: number;
        incomeStatementCogs: number;
        revenueDelta: number;
        cogsDelta: number;
        isBalanced: boolean;
    };
}

async function loadPnlLines(
    startDate: Date,
    endDate: Date,
): Promise<MarginJournalLine[]> {
    const lines = await prisma.journalLine.findMany({
        where: {
            account: { type: { in: ['REVENUE', 'EXPENSE'] } },
            journalEntry: {
                entryDate: wibRangeBounds(startDate, endDate),
                status: 'POSTED',
                ...nonClosingJournalFilter(),
            },
        },
        select: {
            debit: true,
            credit: true,
            account: {
                select: { code: true, name: true, type: true, category: true },
            },
            journalEntry: {
                select: { id: true, referenceType: true, referenceId: true },
            },
        },
    });
    return lines.flatMap((line) => {
        const side = classifyPnlAccount(
            line.account.type,
            line.account.category,
        );
        if (!side) return [];
        return [
            {
                journalId: line.journalEntry.id,
                referenceType: line.journalEntry.referenceType,
                referenceId: line.journalEntry.referenceId,
                side,
                accountCode: line.account.code,
                accountName: line.account.name,
                amount: incomeStatementAmount(
                    line.account.type,
                    Number(line.debit),
                    Number(line.credit),
                ),
            },
        ];
    });
}

function snapshotItems(value: unknown): InvoiceItemBasis[] | null {
    try {
        const snapshot = readInvoiceSnapshot(value);
        return snapshot
            ? snapshot.items.map((item) => ({
                  productVariantId: item.productVariantId,
                  quantity: item.quantity,
                  netAmount: item.netAmount,
              }))
            : null;
    } catch (error) {
        // A malformed snapshot is reported as "invoice tanpa rincian", never guessed.
        console.error('[ProductMargin] invalid invoice snapshot', error);
        return null;
    }
}

async function loadInvoiceItems(lines: MarginJournalLine[]) {
    const ids = [
        ...new Set(
            lines
                .filter(
                    (l) =>
                        l.side === 'REVENUE' &&
                        l.referenceType === 'SALES_INVOICE' &&
                        l.referenceId,
                )
                .map((l) => l.referenceId as string),
        ),
    ];
    if (ids.length === 0) return new Map<string, InvoiceItemBasis[] | null>();
    const invoices = await prisma.invoice.findMany({
        where: { id: { in: ids } },
        select: { id: true, commercialSnapshot: true },
    });
    return new Map(
        invoices.map((inv) => [inv.id, snapshotItems(inv.commercialSnapshot)]),
    );
}

async function loadMovements(lines: MarginJournalLine[]) {
    const ids = [
        ...new Set(
            lines
                .filter((l) => l.side === 'COGS' && l.referenceId)
                .map((l) => l.referenceId as string),
        ),
    ];
    if (ids.length === 0)
        return new Map<
            string,
            { productVariantId: string; isReturn: boolean }
        >();
    const movements = await prisma.stockMovement.findMany({
        where: { id: { in: ids } },
        select: { id: true, type: true, productVariantId: true },
    });
    return new Map(
        movements.map((m) => [
            m.id,
            {
                productVariantId: m.productVariantId,
                isReturn: m.type === 'RETURN_IN',
            },
        ]),
    );
}

async function loadVariants(ids: string[]): Promise<Map<string, VariantInfo>> {
    if (ids.length === 0) return new Map();
    const variants = await prisma.productVariant.findMany({
        where: { id: { in: ids } },
        select: {
            id: true,
            name: true,
            skuCode: true,
            primaryUnit: true,
            product: { select: { id: true, name: true } },
        },
    });
    return new Map(
        variants.map((v) => [
            v.id,
            {
                name: v.name,
                skuCode: v.skuCode,
                unit: v.primaryUnit,
                productId: v.product.id,
                productName: v.product.name,
            },
        ]),
    );
}

function variantIdsOf(
    invoiceItems: Map<string, InvoiceItemBasis[] | null>,
    movements: Map<string, { productVariantId: string }>,
): string[] {
    const ids = new Set<string>();
    for (const items of invoiceItems.values())
        items?.forEach((i) => ids.add(i.productVariantId));
    for (const m of movements.values()) ids.add(m.productVariantId);
    return [...ids];
}

/**
 * Read-only margin per product sourced from the posted GL, so it ties out to
 * Laba Rugi for the same range. Never writes journals or balances.
 */
export async function getProductMarginReport(
    startDate: Date,
    endDate: Date,
): Promise<ProductMarginReport> {
    const [lines, incomeStatement] = await Promise.all([
        loadPnlLines(startDate, endDate),
        getIncomeStatement(startDate, endDate),
    ]);
    const [invoiceItems, movements] = await Promise.all([
        loadInvoiceItems(lines),
        loadMovements(lines),
    ]);
    const variants = await loadVariants(variantIdsOf(invoiceItems, movements));
    const result = buildProductMargin({
        lines,
        invoiceItems,
        movements,
        variants,
    });

    const revenueDelta = result.totals.revenue - incomeStatement.totalRevenue;
    const cogsDelta = result.totals.cogs - incomeStatement.totalCOGS;
    return {
        ...result,
        startDate,
        endDate,
        reconciliation: {
            incomeStatementRevenue: incomeStatement.totalRevenue,
            incomeStatementCogs: incomeStatement.totalCOGS,
            revenueDelta,
            cogsDelta,
            isBalanced:
                Math.abs(revenueDelta) < RECONCILIATION_TOLERANCE &&
                Math.abs(cogsDelta) < RECONCILIATION_TOLERANCE,
        },
    };
}
