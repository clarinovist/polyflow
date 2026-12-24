// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const { mockToastSuccess, mockToastError, mockCatchUp, mockRefresh } =
    vi.hoisted(() => ({
        mockToastSuccess: vi.fn(),
        mockToastError: vi.fn(),
        mockCatchUp: vi.fn(),
        mockRefresh: vi.fn(),
    }));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: mockRefresh }),
}));
vi.mock('sonner', () => ({
    toast: { success: mockToastSuccess, error: mockToastError },
}));
vi.mock('@/actions/finance/asset-actions', () => ({
    runDepreciationCatchUp: mockCatchUp,
}));

import { MissedDepreciationAlert } from '../MissedDepreciationAlert';

const MONTHS = [
    { year: 2026, month: 9, assetCount: 2, total: 200000, isPeriodOpen: false },
    { year: 2026, month: 10, assetCount: 2, total: 200000, isPeriodOpen: true },
    { year: 2026, month: 11, assetCount: 1, total: 100000, isPeriodOpen: true },
];

function openDialog() {
    render(<MissedDepreciationAlert months={MONTHS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Susulkan' }));
}

const select = () =>
    screen.getByLabelText('Mulai dari bulan') as HTMLSelectElement;
const confirmButton = () =>
    screen.getByRole('button', { name: /Bukukan susulan|Memproses/ });
const choose = (value: string) =>
    fireEvent.change(select(), { target: { value } });

beforeEach(() => vi.clearAllMocks());

describe('MissedDepreciationAlert', () => {
    it('renders nothing when no month is missed', () => {
        const { container } = render(<MissedDepreciationAlert months={[]} />);
        expect(container.innerHTML).toBe('');
    });

    it('shows a visible message when the list could not be loaded', () => {
        render(
            <MissedDepreciationAlert months={[]} loadError="Database sibuk" />,
        );
        expect(screen.getByRole('alert').textContent).toContain(
            'Database sibuk',
        );
    });

    it('warns with the number of months and the total', () => {
        render(<MissedDepreciationAlert months={MONTHS} />);

        const alert = screen.getByRole('alert').textContent;
        expect(alert).toContain('3 bulan penyusutan belum dibukukan');
        expect(alert).toMatch(/500\.000/);
    });

    it('requires a start month, with no default, before confirming', () => {
        openDialog();

        expect(select().value).toBe('');
        expect(confirmButton()).toHaveProperty('disabled', true);
        expect(screen.queryByTestId('catch-up-total')).toBeNull();
        expect(screen.getByRole('dialog').textContent).toContain(
            'Periode tertutup',
        );
        expect(screen.getByRole('dialog').textContent).toMatch(/dobel/);
        expect(screen.getByRole('dialog').textContent).toMatch(
            /tanggal hari ini/,
        );
    });

    it('totals only the months from the chosen one', () => {
        openDialog();

        choose('2026-10');

        expect(screen.getByTestId('catch-up-total').textContent).toMatch(
            /2 bulan.*300\.000/,
        );
        expect(confirmButton()).toHaveProperty('disabled', false);
    });

    it('books the chosen month, then reports and refreshes', async () => {
        let resolve: (value: unknown) => void = () => {};
        mockCatchUp.mockReturnValue(new Promise((r) => (resolve = r)));
        openDialog();
        choose('2026-10');

        fireEvent.click(confirmButton());

        expect(mockCatchUp).toHaveBeenCalledWith({ year: 2026, month: 10 });
        expect(confirmButton()).toHaveProperty('disabled', true);

        resolve({
            success: true,
            data: { months: [{}, {}], journalCount: 3, total: 300000 },
        });

        await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
        expect(mockToastSuccess).toHaveBeenCalledWith(
            expect.stringContaining('3 jurnal'),
        );
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows the failure and still refreshes', async () => {
        mockCatchUp.mockResolvedValue({
            success: false,
            error: 'Susulan berhenti di bulan 2026-10',
        });
        openDialog();
        choose('2026-09');

        fireEvent.click(confirmButton());

        await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
        expect(mockToastError).toHaveBeenCalledWith(
            'Susulan berhenti di bulan 2026-10',
        );
        expect(mockToastSuccess).not.toHaveBeenCalled();
    });

    it('shows a generic error when the request itself fails', async () => {
        mockCatchUp.mockRejectedValue(new Error('network'));
        openDialog();
        choose('2026-09');

        fireEvent.click(confirmButton());

        await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
        expect(mockToastError).toHaveBeenCalledWith(
            expect.stringContaining('Gagal'),
        );
    });
});
