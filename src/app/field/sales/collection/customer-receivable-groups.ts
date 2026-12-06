export interface RemainingInput {
    totalAmount: number;
    paidAmount: number;
    creditedAmount?: number;
    priceAdjustmentAmount?: number;
}

/** Sisa tagihan satu nota: total + penyesuaian harga - dibayar - kredit. */
export function invoiceRemaining(invoice: RemainingInput): number {
    return (
        invoice.totalAmount +
        Number(invoice.priceAdjustmentAmount ?? 0) -
        invoice.paidAmount -
        Number(invoice.creditedAmount ?? 0)
    );
}

type GroupableInvoice = RemainingInput & {
    customerId: string | null;
    customerName: string;
};

export interface CustomerInvoiceGroup<T extends GroupableInvoice> {
    key: string;
    customerName: string;
    invoices: T[];
    totalRemaining: number;
}

function groupKey(invoice: GroupableInvoice): string {
    return invoice.customerId ?? `name:${invoice.customerName}`;
}

/** Pure: groups notas per customer; groups keep the order of their first nota. */
export function groupInvoicesByCustomer<T extends GroupableInvoice>(
    invoices: readonly T[],
    getRemaining: (invoice: T) => number,
): CustomerInvoiceGroup<T>[] {
    const membersByKey = new Map<string, T[]>();
    for (const invoice of invoices) {
        const key = groupKey(invoice);
        membersByKey.set(key, [...(membersByKey.get(key) ?? []), invoice]);
    }
    return Array.from(membersByKey, ([key, members]) => ({
        key,
        customerName: members[0]?.customerName ?? '',
        invoices: members,
        totalRemaining: members.reduce(
            (sum, invoice) => sum + getRemaining(invoice),
            0,
        ),
    }));
}
