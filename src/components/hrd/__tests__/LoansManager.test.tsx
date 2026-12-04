// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    listLoans: vi.fn(),
    createLoan: vi.fn(),
    markLoanDefaulted: vi.fn(),
    recordLoanPayment: vi.fn(),
    getLoanPortfolioSummary: vi.fn(),
    getEmployees: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/payroll-monthly', () => ({
    listLoans: (...a: unknown[]) => mocks.listLoans(...a),
    createLoan: (...a: unknown[]) => mocks.createLoan(...a),
    markLoanDefaulted: (...a: unknown[]) => mocks.markLoanDefaulted(...a),
    recordLoanPayment: (...a: unknown[]) => mocks.recordLoanPayment(...a),
    getLoanPortfolioSummary: (...a: unknown[]) =>
        mocks.getLoanPortfolioSummary(...a),
}));
vi.mock('@/actions/admin/employees', () => ({
    getEmployees: (...a: unknown[]) => mocks.getEmployees(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { LoansManager } from '../LoansManager';

const ACTIVE_LOAN = {
    id: 'loan-1',
    loanNumber: 'KB-001',
    date: '2026-11-01T00:00:00.000Z',
    principalAmount: 1_000_000,
    remainingBalance: 600_000,
    repaymentType: 'INSTALLMENT' as const,
    status: 'ACTIVE' as const,
    installmentAmount: 200_000,
    reason: null,
    collateralDescription: null,
    collateralPhotoUrl: null,
    employee: { code: 'K-01', name: 'Karyawan Fiktif' },
    payments: [],
};

describe('LoansManager', () => {
    let confirmSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        confirmSpy = vi.fn().mockReturnValue(true);
        vi.stubGlobal('confirm', confirmSpy);
        mocks.getEmployees.mockResolvedValue({ success: true, data: [] });
        mocks.getLoanPortfolioSummary.mockResolvedValue({ success: false });
        mocks.listLoans.mockResolvedValue({ success: true, data: [ACTIVE_LOAN] });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('shows the loan status in Indonesian', async () => {
        render(<LoansManager />);

        expect(await screen.findByText('Aktif')).toBeTruthy();
        expect(screen.queryByText('ACTIVE')).toBeNull();
    });

    it('confirms a partial payment and records it only once on double click', async () => {
        mocks.recordLoanPayment.mockReturnValue(new Promise(() => {}));
        render(<LoansManager />);
        fireEvent.click(await screen.findByRole('button', { name: 'Bayar' }));
        const amount = (await screen.findByDisplayValue('600000')) as HTMLInputElement;
        fireEvent.change(amount, { target: { value: '150000' } });

        const submit = screen.getByRole('button', { name: 'Catat Pembayaran' });
        fireEvent.click(submit);
        fireEvent.click(submit);

        await waitFor(() => expect(mocks.recordLoanPayment).toHaveBeenCalledTimes(1));
        expect(confirmSpy).toHaveBeenCalledTimes(1);
        expect(String(confirmSpy.mock.calls[0][0])).toContain('KB-001');
        expect(
            (screen.getByRole('button', { name: 'Menyimpan…' }) as HTMLButtonElement)
                .disabled,
        ).toBe(true);
    });

    it('does not record a payment when the confirmation is cancelled', async () => {
        confirmSpy.mockReturnValue(false);
        render(<LoansManager />);
        fireEvent.click(await screen.findByRole('button', { name: 'Bayar' }));

        fireEvent.click(await screen.findByRole('button', { name: 'Catat Pembayaran' }));

        expect(mocks.recordLoanPayment).not.toHaveBeenCalled();
    });

    it('shows a load error instead of an empty list when loading fails', async () => {
        mocks.listLoans.mockResolvedValue({ success: false, error: 'Gagal memuat daftar kasbon' });
        render(<LoansManager />);

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('Gagal memuat daftar kasbon');
        expect(screen.queryByText('Belum ada kasbon')).toBeNull();
    });
});
