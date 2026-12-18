// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const { mockCreate, mockRefresh, mockToast } = vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockRefresh: vi.fn(),
    mockToast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/actions/employee/overtime', () => ({
    createMyOvertimeRequest: (...args: unknown[]) => mockCreate(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({ toast: mockToast }));

import { toBusinessDateString } from '@/lib/utils/timezone';
import { resolveOvertimeDay } from '@/lib/hrd/overtime-presets';
import { OvertimeRequestSheet } from '../OvertimeRequestSheet';

function open() {
    render(<OvertimeRequestSheet />);
    fireEvent.click(screen.getByRole('button', { name: /Ajukan Lembur/i }));
}

const submitButton = () => screen.getByRole('button', { name: 'Kirim Pengajuan' });

describe('OvertimeRequestSheet', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCreate.mockResolvedValue({ success: true, data: { id: 'ot-1' } });
    });

    it('promises only a review by HRD, not a payment amount', () => {
        open();

        expect(screen.getByText(/Pengajuan dikirim ke HRD untuk diperiksa\. Besar lembur yang dibayar mengikuti aturan lembur perusahaan\./)).toBeTruthy();
        expect(screen.queryByText(/dibayar setelah disetujui HRD/)).toBeNull();
    });

    it('sends yesterday with 3 hours and a trimmed note', async () => {
        open();
        expect(submitButton().hasAttribute('disabled')).toBe(true);
        fireEvent.click(await screen.findByRole('button', { name: 'Kemarin' }));
        fireEvent.click(screen.getByRole('button', { name: '3 jam' }));
        fireEvent.change(screen.getByLabelText('Keterangan'), { target: { value: '  Bongkar muat ' } });
        fireEvent.click(submitButton());

        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(mockCreate).toHaveBeenCalledWith({
            workDate: resolveOvertimeDay('YESTERDAY', toBusinessDateString(new Date())),
            hours: 3,
            note: 'Bongkar muat',
        });
        expect(mockToast.success).toHaveBeenCalledWith('Pengajuan lembur terkirim');
    });

    it('shows the server error as a toast', async () => {
        mockCreate.mockResolvedValue({ success: false, error: 'Sudah ada pengajuan lembur pada tanggal tersebut' });
        open();
        fireEvent.click(await screen.findByRole('button', { name: '1 jam' }));
        fireEvent.click(submitButton());

        await waitFor(() =>
            expect(mockToast.error).toHaveBeenCalledWith('Sudah ada pengajuan lembur pada tanggal tersebut'),
        );
        expect(mockRefresh).not.toHaveBeenCalled();
    });
});
