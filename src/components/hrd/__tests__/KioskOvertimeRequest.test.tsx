// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const { mockKioskRequestOvertime } = vi.hoisted(() => ({
    mockKioskRequestOvertime: vi.fn(),
}));

vi.mock('@/actions/admin/kiosk-overtime', () => ({
    kioskRequestOvertime: (...args: unknown[]) => mockKioskRequestOvertime(...args),
}));

import { toBusinessDateString } from '@/lib/utils/timezone';
import { KioskOvertimeRequest } from '../KioskOvertimeRequest';

const EMPLOYEE = { name: 'Budi', code: 'EMP-001' };

function setup(onSubmitted = vi.fn()) {
    render(<KioskOvertimeRequest employee={EMPLOYEE} pin="1234" onSubmitted={onSubmitted} />);
    fireEvent.click(screen.getByRole('button', { name: /Ajukan Lembur/i }));
    return onSubmitted;
}

const submitButton = () => screen.getByRole('button', { name: 'Kirim Pengajuan' });

describe('KioskOvertimeRequest', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockKioskRequestOvertime.mockResolvedValue({ success: true, data: { id: 'ot-1', hours: 1.5 } });
    });

    it('disables the trigger without employee or PIN', () => {
        const { rerender } = render(
            <KioskOvertimeRequest employee={null} pin="1234" onSubmitted={vi.fn()} />,
        );
        const trigger = () => screen.getByRole('button', { name: /Ajukan Lembur/i });
        expect(trigger().hasAttribute('disabled')).toBe(true);
        rerender(<KioskOvertimeRequest employee={EMPLOYEE} pin=" " onSubmitted={vi.fn()} />);
        expect(trigger().hasAttribute('disabled')).toBe(true);
    });

    it('promises only a review by HRD, not a payment amount', () => {
        setup();

        expect(screen.getByText(/Pengajuan dikirim ke HRD untuk diperiksa\. Besar lembur yang dibayar mengikuti aturan lembur perusahaan\./)).toBeTruthy();
        expect(screen.queryByText(/dibayar setelah disetujui HRD/)).toBeNull();
    });

    it('keeps submit disabled until a valid number of hours is chosen', async () => {
        setup();
        expect(submitButton().hasAttribute('disabled')).toBe(true);
        fireEvent.click(await screen.findByRole('button', { name: 'Lainnya' }));
        fireEvent.change(screen.getByLabelText('Jumlah jam lembur'), { target: { value: '1,3' } });
        expect(submitButton().hasAttribute('disabled')).toBe(true);
        expect(screen.getByText(/kelipatan setengah jam/)).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Jumlah jam lembur'), { target: { value: '1,5' } });
        expect(submitButton().hasAttribute('disabled')).toBe(false);
    });

    it('sends today, the hours and no note with the code and PIN', async () => {
        const onSubmitted = setup();
        fireEvent.click(await screen.findByRole('button', { name: 'Lainnya' }));
        fireEvent.change(screen.getByLabelText('Jumlah jam lembur'), { target: { value: '1,5' } });
        fireEvent.click(submitButton());

        await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith({ employeeName: 'Budi', hours: 1.5 }));
        expect(mockKioskRequestOvertime).toHaveBeenCalledWith('EMP-001', '1234', {
            workDate: toBusinessDateString(new Date()),
            hours: 1.5,
            note: undefined,
        });
    });

    it('shows the server error and keeps the dialog open', async () => {
        mockKioskRequestOvertime.mockResolvedValue({ success: false, error: 'PIN salah' });
        const onSubmitted = setup();
        fireEvent.click(await screen.findByRole('button', { name: '2 jam' }));
        fireEvent.click(submitButton());

        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'PIN salah');
        expect(onSubmitted).not.toHaveBeenCalled();
    });
});
