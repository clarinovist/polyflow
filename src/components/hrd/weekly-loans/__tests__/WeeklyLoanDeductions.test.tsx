// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { recordWeeklyLoanDeductions } from '@/actions/hrd/weekly-loan-deductions';
import { WeeklyLoanDeductions } from '../WeeklyLoanDeductions';
import type { LoanDeductionEntry } from '../loan-deduction-draft';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('sonner', () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/actions/hrd/weekly-loan-deductions', () => ({
    recordWeeklyLoanDeductions: vi.fn(),
}));

function entry(
    name: string,
    line: Partial<LoanDeductionEntry['line']> = {},
    payBeforeLoan = 500000,
): LoanDeductionEntry {
    return {
        employeeName: name,
        payBeforeLoan,
        line: {
            loanId: 'loan-' + name,
            loanNumber: 'KSB-' + name,
            status: 'ACTIVE',
            installmentAmount: 100000,
            deducted: 0,
            paidElsewhere: 0,
            suggested: 100000,
            remainingBalance: 300000,
            balanceAfterWeek: 300000,
            ...line,
        },
    };
}

function renderCard(entries: LoanDeductionEntry[], canEdit = true) {
    render(
        <WeeklyLoanDeductions
            weekStart="2026-12-14"
            entries={entries}
            canEdit={canEdit}
            inactiveLoanCount={0}
        />,
    );
}

const inputOf = (name: string) =>
    screen.getByLabelText('Potongan kasbon ' + name) as HTMLInputElement;
function type(name: string, value: string) {
    fireEvent.focus(inputOf(name));
    fireEvent.change(inputOf(name), { target: { value } });
    fireEvent.blur(inputOf(name));
}
const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(recordWeeklyLoanDeductions).mockResolvedValue({
        success: true,
        data: { changed: 1 },
    } as never);
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('WeeklyLoanDeductions', () => {
    it('starts empty except for what is already recorded', () => {
        renderCard([entry('A'), entry('B', { deducted: 70000, suggested: 0 })]);

        expect(inputOf('A').value).toBe('');
        expect(inputOf('B').value).toBe('70.000');
    });

    it('fills instalments on request and sends only the changed rows', async () => {
        renderCard([
            entry('A'),
            entry('B', { deducted: 70000, suggested: 0 }),
            entry('C', { paidElsewhere: 100000, suggested: 0 }),
        ]);

        click('Isi sesuai cicilan');
        expect(inputOf('A').value).toBe('100.000');
        expect(inputOf('C').value).toBe('');
        click('Simpan potongan');

        await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
        expect(recordWeeklyLoanDeductions).toHaveBeenCalledWith({
            weekStart: '2026-12-14',
            items: [{ loanId: 'loan-A', previousAmount: 0, amount: 100000 }],
        });
    });

    it('cancels a recorded deduction by clearing the field', async () => {
        renderCard([entry('B', { deducted: 70000, suggested: 0 })]);

        type('B', '');
        click('Simpan potongan');

        await waitFor(() =>
            expect(recordWeeklyLoanDeductions).toHaveBeenCalledWith({
                weekStart: '2026-12-14',
                items: [{ loanId: 'loan-B', previousAmount: 70000, amount: 0 }],
            }),
        );
    });

    it('blocks an amount above the remaining balance', () => {
        renderCard([entry('A')]);

        type('A', '300001');
        click('Simpan potongan');

        expect(screen.getByRole('alert').textContent).toContain(
            'Melebihi sisa kasbon',
        );
        expect(recordWeeklyLoanDeductions).not.toHaveBeenCalled();
    });

    it('asks before deducting more than this week pays', () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        renderCard([entry('A', {}, 50000)]);

        type('A', '100000');
        click('Simpan potongan');

        expect(confirm.mock.calls[0][0]).toContain('A');
        expect(recordWeeklyLoanDeductions).not.toHaveBeenCalled();
    });

    it('keeps the entries and shows the reason when saving fails', async () => {
        vi.mocked(recordWeeklyLoanDeductions).mockResolvedValue({
            success: false,
            error: 'Muat ulang halaman.',
        } as never);
        renderCard([entry('A')]);

        type('A', '50000');
        click('Simpan potongan');

        await waitFor(() =>
            expect(toast.error).toHaveBeenCalledWith('Muat ulang halaman.'),
        );
        expect(refresh).not.toHaveBeenCalled();
        expect(inputOf('A').value).toBe('50.000');
    });

    it('is read-only without permission to edit', () => {
        renderCard([entry('A')], false);

        expect(inputOf('A').disabled).toBe(true);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
