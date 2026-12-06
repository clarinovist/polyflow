export interface FieldSalesRouteReceivable {
    customerId: string;
    openInvoiceCount: number;
    /** null when the viewer cannot see prices; the invoice count is still shown. */
    remainingAmount: number | null;
}

export interface RouteReceivableInvoiceRow {
    remainingAmount?: unknown;
    salesOrder: { customerId: string | null };
}

function toAmount(value: unknown): number {
    const amount = Number(value ?? 0);
    return Number.isFinite(amount) ? amount : 0;
}

/** Pure: groups open invoices by customer. Amounts stay null without price access. */
export function summarizeRouteReceivables(
    rows: ReadonlyArray<RouteReceivableInvoiceRow>,
    canViewPrices: boolean,
): FieldSalesRouteReceivable[] {
    const totals = new Map<
        string,
        { openInvoiceCount: number; remainingAmount: number }
    >();
    for (const row of rows) {
        const customerId = row.salesOrder.customerId;
        if (!customerId) continue;
        const current = totals.get(customerId) ?? {
            openInvoiceCount: 0,
            remainingAmount: 0,
        };
        totals.set(customerId, {
            openInvoiceCount: current.openInvoiceCount + 1,
            remainingAmount:
                current.remainingAmount + toAmount(row.remainingAmount),
        });
    }
    return Array.from(totals, ([customerId, total]) => ({
        customerId,
        openInvoiceCount: total.openInvoiceCount,
        remainingAmount: canViewPrices ? total.remainingAmount : null,
    }));
}
