// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { toast } from 'sonner';
import { ProrateNewEmployeeCard } from '../ProrateNewEmployeeCard';
import {
    getProrateNewEmployeeSetting,
    updateProrateNewEmployeeSetting,
} from '@/actions/hrd/payroll-monthly';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/actions/hrd/payroll-monthly', () => ({
    getProrateNewEmployeeSetting: vi.fn(),
    updateProrateNewEmployeeSetting: vi.fn(),
}));

const mockedGet = vi.mocked(getProrateNewEmployeeSetting);
const mockedUpdate = vi.mocked(updateProrateNewEmployeeSetting);

const loaded = (isEnabled: boolean, canEdit = true) =>
    ({ success: true, data: { isEnabled, canEdit } }) as never;
const toggle = () =>
    screen.getByRole('switch', { name: 'Prorata karyawan baru' });
const ready = () => waitFor(() => expect(toggle()).toBeTruthy());

describe('ProrateNewEmployeeCard', () => {
    beforeEach(() => vi.resetAllMocks());

    it('shows a loading state before the setting arrives', () => {
        mockedGet.mockReturnValue(new Promise(() => {}));

        render(<ProrateNewEmployeeCard />);

        expect(screen.getByText(/Memuat pengaturan/)).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it('shows the stored value with the explanation', async () => {
        mockedGet.mockResolvedValue(loaded(true));

        render(<ProrateNewEmployeeCard />);
        await ready();

        expect(toggle().getAttribute('aria-checked')).toBe('true');
        expect(screen.getByText(/sebelum tanggal masuk/i)).toBeTruthy();
        expect(screen.getByText(/draft.*dihitung ulang/i)).toBeTruthy();
    });

    it('disables the switch for a user who may not change it', async () => {
        mockedGet.mockResolvedValue(loaded(false, false));

        render(<ProrateNewEmployeeCard />);
        await ready();

        expect(toggle().getAttribute('aria-checked')).toBe('false');
        expect((toggle() as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByText(/Hanya admin atau HRD/)).toBeTruthy();
    });

    it('saves a change and toasts success', async () => {
        mockedGet.mockResolvedValue(loaded(true));
        mockedUpdate.mockResolvedValue({
            success: true,
            data: { isEnabled: false },
        } as never);

        render(<ProrateNewEmployeeCard />);
        await ready();
        fireEvent.click(toggle());

        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(mockedUpdate).toHaveBeenCalledWith({ isEnabled: false });
        expect(toggle().getAttribute('aria-checked')).toBe('false');
    });

    it.each([
        ['a failed result', () => Promise.resolve({ success: false, error: 'Ditolak server' })],
        ['a thrown error', () => Promise.reject(new Error('Ditolak server'))],
    ])('keeps the old value and toasts on %s', async (_name, respond) => {
        mockedGet.mockResolvedValue(loaded(true));
        mockedUpdate.mockImplementation(respond as never);

        render(<ProrateNewEmployeeCard />);
        await ready();
        fireEvent.click(toggle());

        await waitFor(() =>
            expect(toast.error).toHaveBeenCalledWith('Ditolak server'),
        );
        expect(toggle().getAttribute('aria-checked')).toBe('true');
        expect((toggle() as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows a load failure and can retry', async () => {
        mockedGet.mockResolvedValueOnce({
            success: false,
            error: 'Koneksi putus',
        } as never);
        mockedGet.mockResolvedValueOnce(loaded(true));

        render(<ProrateNewEmployeeCard />);

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toMatch(/Koneksi putus/),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        await ready();
    });
});
