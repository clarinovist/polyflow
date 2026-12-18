// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OvertimeSource } from '@/services/hrd/weekly-payroll-policy';

vi.mock('@/actions/hrd/overtime', () => ({
    cancelOvertimeRequest: vi.fn(),
    reviewOvertimeRequest: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import {
    OvertimeActionDialog,
    type OvertimeAction,
    type OvertimeActionTarget,
} from '../OvertimeActionDialog';

afterEach(cleanup);

const target: OvertimeActionTarget = {
    id: 'ot-1',
    summary: 'EMP-001 — Budi, Rab, 15 Jul 2026, 2 jam',
    status: 'PENDING',
    workDate: '2026-07-15',
};

function renderDialog(
    action: OvertimeAction,
    source: OvertimeSource,
    overrides: Partial<OvertimeActionTarget> = {},
) {
    render(
        <OvertimeActionDialog
            action={action}
            target={{ ...target, ...overrides }}
            overtimeSource={source}
            onClose={vi.fn()}
            onDone={vi.fn()}
        />,
    );
}

describe('OvertimeActionDialog', () => {
    it('labels the note as visible to the employee and optional', () => {
        renderDialog('REJECT', 'MANUAL');

        expect(
            screen.getByLabelText('Catatan untuk karyawan (boleh kosong)'),
        ).toBeTruthy();
    });

    it('explains that approving does not change pay under the automatic rule', () => {
        renderDialog('APPROVE', 'AUTO');

        expect(
            screen.getByText(/persetujuan ini tidak mengubah gaji; lembur dibayar dari absensi/),
        ).toBeTruthy();
    });

    it('explains that approved hours enter the pay week under the manual rule', () => {
        renderDialog('APPROVE', 'MANUAL');

        expect(
            screen.getByText(
                'Jam yang disetujui masuk upah lembur minggu gajian tanggal itu.',
            ),
        ).toBeTruthy();
    });

    it('shows a warning box when cancelling an approved request under the manual rule', () => {
        renderDialog('CANCEL', 'MANUAL', { status: 'APPROVED' });

        const warning = screen.getByRole('alert');
        expect(warning.textContent).toContain('Lembur ini tidak dibayar lagi.');
        expect(warning.className).toContain('bg-amber-50');
    });

    it('shows no warning box when rejecting under the manual rule', () => {
        renderDialog('REJECT', 'MANUAL');

        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('Lembur ini tidak dibayar.')).toBeTruthy();
    });

    it('makes the approve button the main button only under the manual rule', () => {
        renderDialog('APPROVE', 'MANUAL');
        expect(screen.getByRole('button', { name: 'Setujui' }).className).toContain(
            'bg-primary',
        );

        cleanup();
        renderDialog('APPROVE', 'AUTO');
        expect(
            screen.getByRole('button', { name: 'Setujui' }).className,
        ).not.toContain('bg-primary');
    });
});
