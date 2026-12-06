import { describe, expect, it } from 'vitest';
import { formatRupiah } from '@/lib/utils/utils';
import { buildReminderText, countOverdueCustomers } from '../reminder-text';

describe('buildReminderText', () => {
    it('states the remaining amount and the Indonesian due date', () => {
        // Arrange
        const input = {
            customerName: 'Toko Contoh',
            invoiceNumber: 'INV-2026-001',
            remaining: 1500000,
            dueDate: new Date(2026, 9, 5),
        };

        // Act
        const text = buildReminderText(input);

        // Assert
        expect(text).toBe(
            `Yth. Toko Contoh, invoice INV-2026-001 sebesar ${formatRupiah(1500000)} sudah lewat jatuh tempo 5 Okt 2026. Mohon dibantu pembayarannya. Terima kasih.`,
        );
    });

    it('uses the Indonesian month abbreviation (Agt) for August', () => {
        // Arrange
        const input = {
            customerName: 'Toko Contoh',
            invoiceNumber: 'INV-2026-002',
            remaining: 250000,
            dueDate: new Date(2026, 7, 17),
        };

        // Act
        const text = buildReminderText(input);

        // Assert
        expect(text).toContain('jatuh tempo 17 Agt 2026.');
    });

    it('accepts a date string as due date', () => {
        // Arrange
        const input = {
            customerName: 'Toko Contoh',
            invoiceNumber: 'INV-2026-003',
            remaining: 100000,
            dueDate: '2026-10-05T12:00:00',
        };

        // Act
        const text = buildReminderText(input);

        // Assert
        expect(text).toContain('jatuh tempo 5 Okt 2026.');
    });

    it('omits the due date when the invoice has none', () => {
        // Arrange
        const input = {
            customerName: 'Toko Contoh',
            invoiceNumber: 'INV-2026-004',
            remaining: 100000,
            dueDate: null,
        };

        // Act
        const text = buildReminderText(input);

        // Assert
        expect(text).toContain('sudah lewat jatuh tempo. Mohon dibantu');
    });
});

describe('countOverdueCustomers', () => {
    it('counts distinct customers that have at least one overdue invoice', () => {
        // Arrange
        const invoices = [
            { customerName: 'Toko A', daysOverdue: 3 },
            { customerName: 'Toko A', daysOverdue: 10 },
            { customerName: 'Toko B', daysOverdue: 1 },
            { customerName: 'Toko C', daysOverdue: 0 },
            { customerName: 'Toko D', daysOverdue: -2 },
        ];

        // Act
        const count = countOverdueCustomers(invoices);

        // Assert
        expect(count).toBe(2);
    });

    it('returns zero when no invoice is overdue', () => {
        // Arrange
        const invoices = [{ customerName: 'Toko A', daysOverdue: 0 }];

        // Act / Assert
        expect(countOverdueCustomers(invoices)).toBe(0);
        expect(countOverdueCustomers([])).toBe(0);
    });
});
