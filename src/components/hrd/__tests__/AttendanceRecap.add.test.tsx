// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import React from 'react';
import { AttendanceRecap } from '../AttendanceRecap';
import * as actions from '@/actions/admin/attendance';
import * as entryActions from '@/actions/hrd/attendance-entry';
import { todayWibDateString } from '@/services/hrd/shift-window';
import { installRadixPolyfills, props } from './attendanceRecapTestKit';

const push = vi.fn();
const refresh = vi.fn();
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
    useRouter: () => ({ push, refresh }),
    useSearchParams: () => params,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/actions/hrd/stale-session-closure', () => ({
    previewStaleSessionClosure: vi.fn(),
    applyStaleSessionClosure: vi.fn(),
}));
vi.mock('@/actions/hrd/attendance-entry', () => ({
    addAttendanceAction: vi.fn(),
    getAttendanceEntryOptions: vi.fn(),
}));
vi.mock('@/actions/admin/attendance', () => ({
    correctAttendance: vi.fn(),
    getAttendanceMonthlySummary: vi.fn(),
    getAttendanceWeeklySummary: vi.fn(),
    listNoRecordAttendance: vi.fn(),
    setAbsent: vi.fn(),
}));

beforeAll(installRadixPolyfills);

const ZED = {
    employeeId: 'e9',
    name: 'Zed Contoh',
    code: 'E009',
    assignedShift: { id: 's1', name: 'Pagi' },
};

function renderRecap(
    overrides: Partial<React.ComponentProps<typeof AttendanceRecap>> = {},
) {
    return render(<AttendanceRecap {...props} {...overrides} />);
}

const headerButton = () =>
    screen.queryByRole('button', { name: 'Tambah Kehadiran' });
const dateField = () => screen.getByLabelText('Tanggal') as HTMLInputElement;

beforeEach(() => {
    vi.clearAllMocks();
    params = new URLSearchParams();
    vi.mocked(actions.listNoRecordAttendance).mockResolvedValue({
        success: true,
        data: { isNonWorkingDay: false, employees: [ZED] },
    } as never);
    vi.mocked(entryActions.getAttendanceEntryOptions).mockResolvedValue({
        success: true,
        data: [{ ...ZED, assignedShiftId: 's1' }],
    } as never);
    vi.mocked(entryActions.addAttendanceAction).mockResolvedValue({
        success: true,
        data: { id: 'rec-1', workDate: '2026-11-10' },
    } as never);
});

describe('AttendanceRecap — tambah kehadiran', () => {
    it('tanpa izin tidak menampilkan tombol apa pun', async () => {
        renderRecap({ initialStatus: 'norecord' });

        await screen.findByText('Zed Contoh');
        expect(headerButton()).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'Tambah hadir' }),
        ).toBeNull();
    });

    it('membuka dialog dengan tanggal yang sedang dilihat', () => {
        renderRecap({ canAddAttendance: true });

        fireEvent.click(headerButton() as HTMLElement);

        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(dateField().value).toBe('2026-11-10');
    });

    it('memakai hari ini bila tanggal yang dilihat belum tiba', () => {
        renderRecap({ canAddAttendance: true, currentDate: '2999-01-01' });

        fireEvent.click(headerButton() as HTMLElement);

        expect(dateField().value).toBe(todayWibDateString());
    });

    it('tidak menampilkan tombol di luar mode harian', () => {
        vi.mocked(actions.getAttendanceWeeklySummary).mockResolvedValue({
            success: true,
            data: [],
        } as never);
        params = new URLSearchParams('mode=weekly');
        renderRecap({ canAddAttendance: true });

        expect(headerButton()).toBeNull();
    });

    it('dari daftar belum absen: karyawan terisi, lalu data dimuat ulang', async () => {
        renderRecap({ canAddAttendance: true, initialStatus: 'norecord' });
        fireEvent.click(
            await screen.findByRole('button', { name: 'Tambah hadir' }),
        );
        const dialog = screen.getByRole('dialog');
        expect(dialog.textContent).toContain('Zed Contoh');

        fireEvent.change(screen.getByLabelText('Alasan'), {
            target: { value: 'Lupa absen' },
        });
        const save = screen.getByRole('button', { name: 'Simpan kehadiran' });
        await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
        fireEvent.click(save);

        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(actions.listNoRecordAttendance).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});
