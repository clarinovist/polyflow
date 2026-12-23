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
    {
        id: 'r1',
        machineType: 'EXTRUDER' as const,
        ratePerKg: 150,
        status: 'ACTIVE',
        tierThresholdKg: null,
        upperRatePerKg: null,
    },
];

const TIERED_ROWS = [
    {
        id: 'r1',
        machineType: 'EXTRUDER' as const,
        ratePerKg: 100,
        status: 'ACTIVE',
        tierThresholdKg: 300,
        upperRatePerKg: 150,
    },
];

const clickSimpan = () => fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));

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
        const input = screen.getByLabelText('Tarif di bawah batas Extruder') as HTMLInputElement;

        fireEvent.change(input, { target: { value: '' } });
        clickSimpan();

        expect(input.value).toBe('');
        expect(mocks.upsert).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalled();
    });

    it('saves the typed rate as flat when the tier inputs are empty', async () => {
        render(<PieceRateTable initialRows={ROWS} />);

        fireEvent.change(screen.getByLabelText('Tarif di bawah batas Extruder'), {
            target: { value: '175' },
        });
        clickSimpan();

        await waitFor(() =>
            expect(mocks.upsert).toHaveBeenCalledWith({
                machineType: 'EXTRUDER',
                ratePerKg: 175,
                status: 'ACTIVE',
                tierThresholdKg: null,
                upperRatePerKg: null,
            }),
        );
    });

    it('shows the saved tier in the tier inputs', () => {
        render(<PieceRateTable initialRows={TIERED_ROWS} />);

        expect((screen.getByLabelText('Batas kg Extruder') as HTMLInputElement).value).toBe('300');
        expect(
            (screen.getByLabelText('Tarif mulai batas Extruder') as HTMLInputElement).value,
        ).toBe('150');
    });

    it('saves a tier pair together with the base rate', async () => {
        render(<PieceRateTable initialRows={ROWS} />);

        fireEvent.change(screen.getByLabelText('Batas kg Extruder'), { target: { value: '300' } });
        fireEvent.change(screen.getByLabelText('Tarif mulai batas Extruder'), {
            target: { value: '150' },
        });
        clickSimpan();

        await waitFor(() =>
            expect(mocks.upsert).toHaveBeenCalledWith({
                machineType: 'EXTRUDER',
                ratePerKg: 150,
                status: 'ACTIVE',
                tierThresholdKg: 300,
                upperRatePerKg: 150,
            }),
        );
    });

    it('refuses a half-filled tier without saving', () => {
        render(<PieceRateTable initialRows={ROWS} />);

        fireEvent.change(screen.getByLabelText('Batas kg Extruder'), { target: { value: '300' } });
        clickSimpan();

        expect(mocks.upsert).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalled();
    });

    it('clears the tier when both tier inputs are emptied', async () => {
        render(<PieceRateTable initialRows={TIERED_ROWS} />);

        fireEvent.change(screen.getByLabelText('Batas kg Extruder'), { target: { value: '' } });
        fireEvent.change(screen.getByLabelText('Tarif mulai batas Extruder'), {
            target: { value: '' },
        });
        clickSimpan();

        await waitFor(() =>
            expect(mocks.upsert).toHaveBeenCalledWith({
                machineType: 'EXTRUDER',
                ratePerKg: 100,
                status: 'ACTIVE',
                tierThresholdKg: null,
                upperRatePerKg: null,
            }),
        );
    });
});
