import { describe, expect, it } from 'vitest';
import { summarizeRouteReceivables } from '../route-receivables';

describe('summarizeRouteReceivables', () => {
    it('counts open invoices and sums remaining balance per customer when prices are visible', () => {
        // Arrange
        const rows = [
            { remainingAmount: 100, salesOrder: { customerId: 'c1' } },
            { remainingAmount: 250.5, salesOrder: { customerId: 'c1' } },
            { remainingAmount: 40, salesOrder: { customerId: 'c2' } },
        ];

        // Act
        const result = summarizeRouteReceivables(rows, true);

        // Assert
        expect(result).toEqual([
            { customerId: 'c1', openInvoiceCount: 2, remainingAmount: 350.5 },
            { customerId: 'c2', openInvoiceCount: 1, remainingAmount: 40 },
        ]);
    });

    it('keeps the invoice count but withholds amounts when prices are hidden', () => {
        // Arrange
        const rows = [
            { salesOrder: { customerId: 'c1' } },
            { salesOrder: { customerId: 'c1' } },
        ];

        // Act
        const result = summarizeRouteReceivables(rows, false);

        // Assert
        expect(result).toEqual([
            { customerId: 'c1', openInvoiceCount: 2, remainingAmount: null },
        ]);
    });

    it('skips invoices whose sales order has no customer', () => {
        // Arrange
        const rows = [{ remainingAmount: 10, salesOrder: { customerId: null } }];

        // Act + Assert
        expect(summarizeRouteReceivables(rows, true)).toEqual([]);
    });

    it('returns an empty list when there are no open invoices', () => {
        expect(summarizeRouteReceivables([], true)).toEqual([]);
    });
});
