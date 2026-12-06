// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CustomerReceivableGroup } from '../CustomerReceivableGroup';

afterEach(cleanup);

describe('CustomerReceivableGroup', () => {
    it('shows customer name, open nota count, and total remaining balance in the summary', () => {
        render(
            <CustomerReceivableGroup
                customerName="Toko A"
                invoiceCount={2}
                totalRemaining={230000}
                defaultOpen={false}
            >
                <p>Nota INV-001</p>
            </CustomerReceivableGroup>,
        );

        expect(screen.getByText('Toko A')).toBeTruthy();
        expect(screen.getByText('2 nota terbuka')).toBeTruthy();
        expect(screen.getByText(/230\.000/)).toBeTruthy();
    });

    it('keeps nota rows reachable inside the group', () => {
        render(
            <CustomerReceivableGroup customerName="Toko A" invoiceCount={1} totalRemaining={1} defaultOpen={false}>
                <p>Nota INV-001</p>
            </CustomerReceivableGroup>,
        );

        expect(screen.getByText('Nota INV-001')).toBeTruthy();
    });

    it('opens the group when defaultOpen is true so a deep-linked nota is visible', () => {
        const { container } = render(
            <CustomerReceivableGroup customerName="Toko A" invoiceCount={1} totalRemaining={1} defaultOpen>
                <p>Nota INV-001</p>
            </CustomerReceivableGroup>,
        );

        expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(true);
    });
});
