// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileQueueRow } from '../MobileQueueRow';

vi.mock('next/link', () => ({
    default: ({
        children,
        ...props
    }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a {...props}>{children}</a>
    ),
}));

afterEach(cleanup);

describe('MobileQueueRow', () => {
    it('renders the label and a monospace tabular count', () => {
        // Arrange + Act
        render(<MobileQueueRow label="Draft PO" value={3} unit="dokumen" />);

        // Assert
        const count = screen.getByText('3');
        expect(count.className).toContain('font-mono');
        expect(count.className).toContain('tabular-nums');
        expect(screen.getByText('Draft PO')).toBeTruthy();
        expect(screen.getByText('dokumen')).toBeTruthy();
    });

    it('renders a link only when an href is given', () => {
        render(
            <MobileQueueRow
                label="Piutang"
                value={1}
                href="/finance/mobile/tasks?type=AR"
            />,
        );
        expect(
            screen.getByRole('link', { name: /Piutang/ }).getAttribute('href'),
        ).toBe('/finance/mobile/tasks?type=AR');
    });

    it('renders a non-interactive row when no href is given', () => {
        render(<MobileQueueRow label="Draft Jurnal" value={0} />);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('0')).toBeTruthy();
    });

    it('shows a placeholder for an unavailable count instead of zero', () => {
        render(<MobileQueueRow label="Piutang" value="—" />);
        expect(screen.getByText('—')).toBeTruthy();
        expect(screen.queryByText('0')).toBeNull();
    });

    it('uses the stop border tone for critical rows', () => {
        const { container } = render(
            <MobileQueueRow label="ETA Terlewat" value={2} tone="stop" />,
        );
        expect(container.firstElementChild?.className).toContain(
            'border-l-kiosk-stop',
        );
    });
});
