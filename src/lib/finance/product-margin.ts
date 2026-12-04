/**
 * Pure attribution rules for the GL-based product margin report.
 * Every rupiah of the income statement's revenue and HPP lands in exactly one
 * row: a product variant or an explicit non-product row, so the report always
 * ties out to Laba Rugi.
 */

export type PnlSide = 'REVENUE' | 'COGS';

export type MarginAdjustmentKind =
    | 'RETURN'
    | 'INVOICE_WITHOUT_DETAIL'
    | 'OTHER_REVENUE'
    | 'PERIOD_COST';

export interface MarginJournalLine {
    journalId: string;
    referenceType: string | null;
    referenceId: string | null;
    side: PnlSide;
    accountCode: string;
    accountName: string;
    /** Income-statement sign: positive revenue / positive cost. */
    amount: number;
}

export interface InvoiceItemBasis {
    productVariantId: string;
    quantity: number;
    netAmount: string;
}

export interface VariantInfo {
    name: string;
    skuCode: string | null;
    unit: string | null;
    productId: string;
    productName: string;
}

export interface ProductMarginInput {
    lines: MarginJournalLine[];
    /** null = invoice without a usable commercial snapshot. */
    invoiceItems: Map<string, InvoiceItemBasis[] | null>;
    movements: Map<string, { productVariantId: string; isReturn: boolean }>;
    variants: Map<string, VariantInfo>;
}

export interface ProductMarginRow {
    productVariantId: string;
    variantName: string;
    skuCode: string | null;
    unit: string | null;
    productId: string;
    productName: string;
    quantity: number;
    revenue: number;
    cogs: number;
    margin: number;
    marginPercent: number | null;
}

export interface ProductMarginGroupRow {
    productId: string;
    productName: string;
    variantCount: number;
    revenue: number;
    cogs: number;
    margin: number;
    marginPercent: number | null;
}

export interface MarginAdjustmentRow {
    kind: MarginAdjustmentKind;
    revenue: number;
    cogs: number;
    margin: number;
    journalCount: number;
    accounts: { code: string; name: string; amount: number }[];
}

export interface MarginTotals {
    revenue: number;
    cogs: number;
    margin: number;
    marginPercent: number | null;
}

export interface ProductMarginResult {
    rows: ProductMarginRow[];
    groups: ProductMarginGroupRow[];
    adjustments: MarginAdjustmentRow[];
    productTotals: MarginTotals;
    totals: MarginTotals;
}

const toCents = (value: number) => Math.round(value * 100);
const fromCents = (cents: number) => cents / 100;

/** Same sign rule as getIncomeStatement's netBalance. */
export function incomeStatementAmount(
    accountType: string,
    debit: number,
    credit: number,
): number {
    const value = credit - debit;
    return accountType === 'REVENUE' ? value : -value;
}

/** Same bucket rule as getIncomeStatement (category first, type fallback). */
export function classifyPnlAccount(
    accountType: string,
    category: string | null,
): PnlSide | null {
    if (category === 'OPERATING_REVENUE') return 'REVENUE';
    if (category === 'COGS') return 'COGS';
    const known = ['OPERATING_EXPENSE', 'OTHER_REVENUE', 'OTHER_EXPENSE'];
    if (category && known.includes(category)) return null;
    return accountType === 'REVENUE' ? 'REVENUE' : null;
}

/** Split cents by weight; rounding remainder goes to the heaviest weight. */
export function allocateCents(
    total: number,
    weights: number[],
): number[] | null {
    const sum = weights.reduce((s, w) => s + w, 0);
    if (weights.length === 0 || sum <= 0) return null;
    const parts = weights.map((w) => Math.round((total * w) / sum));
    const diff = total - parts.reduce((s, p) => s + p, 0);
    const heaviest = weights.indexOf(Math.max(...weights));
    parts[heaviest] += diff;
    return parts;
}

function percent(margin: number, revenue: number): number | null {
    return revenue > 0 ? (margin / revenue) * 100 : null;
}

function totalsOf(revenueCents: number, cogsCents: number): MarginTotals {
    const revenue = fromCents(revenueCents);
    const margin = fromCents(revenueCents - cogsCents);
    return {
        revenue,
        cogs: fromCents(cogsCents),
        margin,
        marginPercent: percent(margin, revenue),
    };
}

interface VariantAcc {
    revenue: number;
    cogs: number;
    quantity: number;
}
interface AdjustmentAcc {
    revenue: number;
    cogs: number;
    journals: Set<string>;
    accounts: Map<string, { name: string; amount: number }>;
}

class MarginLedger {
    readonly variants = new Map<string, VariantAcc>();
    readonly adjustments = new Map<MarginAdjustmentKind, AdjustmentAcc>();

    addVariant(id: string, side: PnlSide, cents: number, quantity = 0) {
        const acc = this.variants.get(id) ?? {
            revenue: 0,
            cogs: 0,
            quantity: 0,
        };
        if (side === 'REVENUE') acc.revenue += cents;
        else acc.cogs += cents;
        acc.quantity += quantity;
        this.variants.set(id, acc);
    }

    addAdjustment(kind: MarginAdjustmentKind, line: MarginJournalLine) {
        const acc = this.adjustments.get(kind) ?? {
            revenue: 0,
            cogs: 0,
            journals: new Set<string>(),
            accounts: new Map(),
        };
        const cents = toCents(line.amount);
        if (line.side === 'REVENUE') acc.revenue += cents;
        else acc.cogs += cents;
        acc.journals.add(line.journalId);
        const account = acc.accounts.get(line.accountCode) ?? {
            name: line.accountName,
            amount: 0,
        };
        account.amount += cents;
        acc.accounts.set(line.accountCode, account);
        this.adjustments.set(kind, acc);
    }
}

function attributeInvoiceRevenue(
    ledger: MarginLedger,
    journalLines: MarginJournalLine[],
    items: InvoiceItemBasis[] | null | undefined,
) {
    const totalCents = journalLines.reduce((s, l) => s + toCents(l.amount), 0);
    const weights = (items ?? []).map((i) =>
        Math.max(0, toCents(Number(i.netAmount))),
    );
    const parts = items ? allocateCents(totalCents, weights) : null;
    if (!items || !parts) {
        journalLines.forEach((l) =>
            ledger.addAdjustment('INVOICE_WITHOUT_DETAIL', l),
        );
        return;
    }
    items.forEach((item, index) =>
        ledger.addVariant(
            item.productVariantId,
            'REVENUE',
            parts[index],
            item.quantity,
        ),
    );
}

function attributeRevenue(ledger: MarginLedger, input: ProductMarginInput) {
    const byJournal = new Map<string, MarginJournalLine[]>();
    for (const line of input.lines) {
        if (line.side !== 'REVENUE') continue;
        if (line.referenceType === 'SALES_RETURN') {
            ledger.addAdjustment('RETURN', line);
        } else if (line.referenceType === 'SALES_INVOICE' && line.referenceId) {
            byJournal.set(line.journalId, [
                ...(byJournal.get(line.journalId) ?? []),
                line,
            ]);
        } else {
            ledger.addAdjustment('OTHER_REVENUE', line);
        }
    }
    for (const journalLines of byJournal.values()) {
        const invoiceId = journalLines[0].referenceId as string;
        attributeInvoiceRevenue(
            ledger,
            journalLines,
            input.invoiceItems.get(invoiceId),
        );
    }
}

function attributeCogs(ledger: MarginLedger, input: ProductMarginInput) {
    for (const line of input.lines) {
        if (line.side !== 'COGS') continue;
        const movement = line.referenceId
            ? input.movements.get(line.referenceId)
            : undefined;
        if (!movement) ledger.addAdjustment('PERIOD_COST', line);
        else if (movement.isReturn) ledger.addAdjustment('RETURN', line);
        else
            ledger.addVariant(
                movement.productVariantId,
                'COGS',
                toCents(line.amount),
            );
    }
}

function buildRows(
    ledger: MarginLedger,
    variants: Map<string, VariantInfo>,
): ProductMarginRow[] {
    return [...ledger.variants.entries()]
        .map(([id, acc]) => {
            const info = variants.get(id);
            const totals = totalsOf(acc.revenue, acc.cogs);
            return {
                productVariantId: id,
                variantName: info?.name ?? id,
                skuCode: info?.skuCode ?? null,
                unit: info?.unit ?? null,
                productId: info?.productId ?? id,
                productName: info?.productName ?? info?.name ?? id,
                quantity: acc.quantity,
                revenue: totals.revenue,
                cogs: totals.cogs,
                margin: totals.margin,
                marginPercent: totals.marginPercent,
            };
        })
        .sort((a, b) => b.margin - a.margin);
}

function buildGroups(rows: ProductMarginRow[]): ProductMarginGroupRow[] {
    const groups = new Map<
        string,
        { name: string; count: number; revenue: number; cogs: number }
    >();
    for (const row of rows) {
        const g = groups.get(row.productId) ?? {
            name: row.productName,
            count: 0,
            revenue: 0,
            cogs: 0,
        };
        g.count += 1;
        g.revenue += toCents(row.revenue);
        g.cogs += toCents(row.cogs);
        groups.set(row.productId, g);
    }
    return [...groups.entries()]
        .map(([productId, g]) => {
            const totals = totalsOf(g.revenue, g.cogs);
            return {
                productId,
                productName: g.name,
                variantCount: g.count,
                ...totals,
            };
        })
        .sort((a, b) => b.margin - a.margin);
}

const ADJUSTMENT_ORDER: MarginAdjustmentKind[] = [
    'RETURN',
    'INVOICE_WITHOUT_DETAIL',
    'OTHER_REVENUE',
    'PERIOD_COST',
];

function buildAdjustments(ledger: MarginLedger): MarginAdjustmentRow[] {
    return ADJUSTMENT_ORDER.flatMap((kind) => {
        const acc = ledger.adjustments.get(kind);
        if (!acc) return [];
        const totals = totalsOf(acc.revenue, acc.cogs);
        const accounts = [...acc.accounts.entries()]
            .map(([code, a]) => ({
                code,
                name: a.name,
                amount: fromCents(a.amount),
            }))
            .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
        return [
            {
                kind,
                revenue: totals.revenue,
                cogs: totals.cogs,
                margin: totals.margin,
                journalCount: acc.journals.size,
                accounts,
            },
        ];
    });
}

export function buildProductMargin(
    input: ProductMarginInput,
): ProductMarginResult {
    const ledger = new MarginLedger();
    attributeRevenue(ledger, input);
    attributeCogs(ledger, input);

    const rows = buildRows(ledger, input.variants);
    const productRevenue = [...ledger.variants.values()].reduce(
        (s, v) => s + v.revenue,
        0,
    );
    const productCogs = [...ledger.variants.values()].reduce(
        (s, v) => s + v.cogs,
        0,
    );
    const adjustRevenue = [...ledger.adjustments.values()].reduce(
        (s, a) => s + a.revenue,
        0,
    );
    const adjustCogs = [...ledger.adjustments.values()].reduce(
        (s, a) => s + a.cogs,
        0,
    );

    return {
        rows,
        groups: buildGroups(rows),
        adjustments: buildAdjustments(ledger),
        productTotals: totalsOf(productRevenue, productCogs),
        totals: totalsOf(
            productRevenue + adjustRevenue,
            productCogs + adjustCogs,
        ),
    };
}
