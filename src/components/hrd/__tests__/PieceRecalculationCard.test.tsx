// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    preview: vi.fn(),
    apply: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/piece-recalculation', () => ({
    previewPieceRecalculationAction: (...a: unknown[]) => mocks.preview(...a),
    applyPieceRecalculationAction: (...a: unknown[]) => mocks.apply(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { PieceRecalculationCard } from '../PieceRecalculationCard';

const PREVIEW = {
    from: '2026-12-18',
    to: '2026-12-24',
    rows: [
        {
            employeeId: 'op-a',
            employeeName: 'Fiktif Satu',
            employeeCode: 'EMP-1',
            date: '2026-12-18',
            kg: 334.8,
            before: 137400,
            after: 167400,
        },
    ],
    totalBefore: 137400,
    totalAfter: 167400,
    checkedCount: 3,
    frozenCount: 1,
};

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const button = (name: string) =>
    screen.getByRole('button', { name }) as HTMLButtonElement;

function fillRange() {
    fireEvent.change(field('Dari tanggal'), { target: { value: '2026-12-18' } });
    fireEvent.change(field('Sampai tanggal'), { target: { value: '2026-12-24' } });
}

async function showPreview() {
    fillRange();
    fireEvent.click(button('Lihat dampak'));
    await screen.findByRole('table');
    // Tabel bisa tampil sesaat sebelum status "menghitung" selesai.
    await waitFor(() => expect(button('Terapkan').disabled).toBe(false));
}

async function confirmApply() {
    fireEvent.click(button('Terapkan'));
    const dialog = await screen.findByRole('alertdialog');
    expect(mocks.apply).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ya, terapkan' }));
}

describe('PieceRecalculationCard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.preview.mockResolvedValue({ success: true, data: PREVIEW });
        mocks.apply.mockResolvedValue({
            success: true,
            data: { changedCount: 1, totalBefore: 137400, totalAfter: 167400 },
        });
    });

    afterEach(cleanup);

    it('starts with empty dates and waits for both before checking', () => {
        render(<PieceRecalculationCard />);

        expect(field('Dari tanggal').value).toBe('');
        expect(field('Sampai tanggal').value).toBe('');
        expect(button('Lihat dampak').disabled).toBe(true);
        expect(screen.queryByRole('button', { name: 'Terapkan' })).toBeNull();
    });

    it('shows each change, the totals, and the paid-week warning', async () => {
        render(<PieceRecalculationCard />);

        await showPreview();

        expect(mocks.preview).toHaveBeenCalledWith({
            from: '2026-12-18',
            to: '2026-12-24',
        });
        const [head, line, total] = screen.getAllByRole('row');
        expect(
            within(head).getAllByRole('columnheader').map((c) => c.textContent),
        ).toEqual(['Karyawan', 'Tanggal', 'Kg', 'Upah sekarang', 'Upah baru', 'Selisih']);
        expect(line.textContent).toContain('Fiktif Satu');
        expect(line.textContent).toContain('334,8');
        expect(line.textContent).toContain('Rp 137.400');
        expect(line.textContent).toContain('Rp 167.400');
        expect(line.textContent).toContain('+Rp 30.000');
        expect(total.textContent).toContain('Total');
        expect(screen.getByText(/gajinya sudah dibayar/)).toBeTruthy();
        expect(screen.getByText(/1 catatan produksi tidak diubah/)).toBeTruthy();
    });

    it('drops the old preview when a date changes', async () => {
        render(<PieceRecalculationCard />);
        await showPreview();

        fireEvent.change(field('Sampai tanggal'), { target: { value: '2026-12-23' } });

        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Terapkan' })).toBeNull();
    });

    it('applies the previewed range and summary only after confirmation', async () => {
        render(<PieceRecalculationCard />);
        await showPreview();

        await confirmApply();

        await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
        expect(mocks.apply).toHaveBeenCalledWith({
            from: '2026-12-18',
            to: '2026-12-24',
            expected: { changedCount: 1, totalBefore: 137400, totalAfter: 167400 },
        });
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('shows the server message and requires a new preview when applying fails', async () => {
        mocks.apply.mockResolvedValue({ success: false, error: 'Lihat pratinjau lagi.' });
        render(<PieceRecalculationCard />);
        await showPreview();

        await confirmApply();

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith('Lihat pratinjau lagi.'),
        );
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('says so and offers nothing to apply when nothing changes', async () => {
        mocks.preview.mockResolvedValue({
            success: true,
            data: { ...PREVIEW, rows: [], totalBefore: 0, totalAfter: 0, frozenCount: 0 },
        });
        render(<PieceRecalculationCard />);
        fillRange();

        fireEvent.click(button('Lihat dampak'));

        expect(await screen.findByText(/Tidak ada upah yang berubah/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Terapkan' })).toBeNull();
    });

    it.each([
        ['refused', () => mocks.preview.mockResolvedValue({ success: false, error: 'Tanggal tidak valid' }), 'Tanggal tidak valid'],
        ['unreachable', () => mocks.preview.mockRejectedValue(new Error('offline')), 'Gagal menghitung dampak. Coba lagi.'],
    ])('reports a %s preview', async (_name, arrange, message) => {
        arrange();
        render(<PieceRecalculationCard />);
        fillRange();

        fireEvent.click(button('Lihat dampak'));

        await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message));
        expect(screen.queryByRole('table')).toBeNull();
    });
});
