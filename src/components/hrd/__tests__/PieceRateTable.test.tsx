// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    upsert: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/piece-rates', () => ({
    upsertProcessPieceRate: (...a: unknown[]) => mocks.upsert(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { PieceRateTable } from '../PieceRateTable';

const ROWS = [
    { id: 'r1', machineType: 'EXTRUDER' as const, ratePerKg: 150, status: 'ACTIVE' },
];

describe('PieceRateTable', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.upsert.mockResolvedValue({
            success: true,
            data: { ...ROWS[0], ratePerKg: 175 },
        });
    });

    afterEach(cleanup);

    it('shows Indonesian labels instead of raw enums', () => {
        render(<PieceRateTable initialRows={ROWS} />);

        expect(screen.getByText('Extruder')).toBeTruthy();
        expect(screen.getByText('Aktif')).toBeTruthy();
        expect(screen.queryByText('ACTIVE')).toBeNull();
    });

    it('keeps an emptied input empty and refuses to save it as 0', () => {
        render(<PieceRateTable initialRows={ROWS} />);
        const input = screen.getByLabelText('Tarif per kg Extruder') as HTMLInputElement;

        fireEvent.change(input, { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        expect(input.value).toBe('');
        expect(mocks.upsert).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalled();
    });

    it('saves the typed rate', async () => {
        render(<PieceRateTable initialRows={ROWS} />);

        fireEvent.change(screen.getByLabelText('Tarif per kg Extruder'), {
            target: { value: '175' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

        await waitFor(() =>
            expect(mocks.upsert).toHaveBeenCalledWith({
                machineType: 'EXTRUDER',
                ratePerKg: 175,
                status: 'ACTIVE',
            }),
        );
    });
});
