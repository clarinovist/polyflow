import { describe, expect, it } from 'vitest';
import {
    groupInvoicesByCustomer,
    invoiceRemaining,
} from '../customer-receivable-groups';

type Nota = {
    id: string;
    customerId: string | null;
    customerName: string;
    totalAmount: number;
    paidAmount: number;
    creditedAmount?: number;
    priceAdjustmentAmount?: number;
};

const notaA: Nota = { id: 'i1', customerId: 'c1', customerName: 'Toko A', totalAmount: 100, paidAmount: 30, creditedAmount: 0, priceAdjustmentAmount: 0 };
const notaB: Nota = { id: 'i2', customerId: 'c2', customerName: 'Toko B', totalAmount: 500, paidAmount: 0 };
const notaC: Nota = { id: 'i3', customerId: 'c1', customerName: 'Toko A', totalAmount: 200, paidAmount: 0, creditedAmount: 50, priceAdjustmentAmount: 10 };

describe('invoiceRemaining', () => {
    it('subtracts payments and credits from the total after price adjustment', () => {
        expect(
            invoiceRemaining({ totalAmount: 100, paidAmount: 20, creditedAmount: 10, priceAdjustmentAmount: 5 }),
        ).toBe(75);
    });

    it('treats missing adjustment and credit as zero', () => {
        expect(invoiceRemaining({ totalAmount: 100, paidAmount: 40 })).toBe(60);
    });
});

describe('groupInvoicesByCustomer', () => {
    it('groups notas per customer in first-appearance order and sums their remaining balance', () => {
        // Arrange + Act
        const groups = groupInvoicesByCustomer([notaA, notaB, notaC], invoiceRemaining);

        // Assert
        expect(groups.map((group) => group.key)).toEqual(['c1', 'c2']);
        expect(groups[0]).toMatchObject({
            customerName: 'Toko A',
            totalRemaining: 70 + 160,
        });
        expect(groups[0].invoices.map((inv) => inv.id)).toEqual(['i1', 'i3']);
        expect(groups[1].invoices.map((inv) => inv.id)).toEqual(['i2']);
    });

    it('falls back to the customer name when the sales order has no customer id', () => {
        // Arrange
        const orphanA: Nota = { ...notaA, id: 'o1', customerId: null };
        const orphanA2: Nota = { ...notaA, id: 'o2', customerId: null };
        const orphanB: Nota = { ...notaB, id: 'o3', customerId: null, customerName: 'Toko Lain' };

        // Act
        const groups = groupInvoicesByCustomer([orphanA, orphanA2, orphanB], invoiceRemaining);

        // Assert
        expect(groups.map((group) => group.invoices.length)).toEqual([2, 1]);
    });

    it('returns an empty list when there are no notas', () => {
        expect(groupInvoicesByCustomer([], invoiceRemaining)).toEqual([]);
    });
});
