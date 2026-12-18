// @vitest-environment jsdom
import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShiftRoster } from '@/services/hrd/shift-roster-service';

const mocks = vi.hoisted(() => ({
    load: vi.fn(),
    save: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/shift-roster', () => ({
    getShiftRoster: (...a: unknown[]) => mocks.load(...a),
    saveShiftRosterAction: (...a: unknown[]) => mocks.save(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { ShiftRosterPlanner } from '../ShiftRosterPlanner';

const ROSTER: ShiftRoster = {
    shifts: [
        { id: 's-pagi', name: 'Pagi', startTime: '07:00', endTime: '15:00' },
        { id: 's-sore', name: 'Sore', startTime: '15:00', endTime: '23:00' },
        { id: 's-malam', name: 'Malam', startTime: '23:00', endTime: '07:00' },
    ],
    employees: [
        { id: 'e-1', code: 'EMP-1', name: 'Ali', rosterShiftId: 's-pagi', currentShiftName: 'Pagi' },
        { id: 'e-2', code: 'EMP-2', name: 'Budi', rosterShiftId: null, currentShiftName: 'Kantor' },
        { id: 'e-3', code: 'BOR-3', name: 'Citra', rosterShiftId: null, currentShiftName: null },
        { id: 'e-4', code: 'EMP-4', name: 'Dewi', rosterShiftId: 's-malam', currentShiftName: 'Malam' },
    ],
};

function renderPlanner(props: Partial<Parameters<typeof ShiftRosterPlanner>[0]> = {}) {
    render(
        <ShiftRosterPlanner
            initialFrom="2026-12-21"
            initialTo="2026-12-27"
            initialRoster={ROSTER}
            canEdit
            {...props}
        />,
    );
}

const column = (name: string) => screen.getByRole('group', { name });
const pick = (name: string) =>
    screen.getByRole('checkbox', { name: 'Pilih ' + name }) as HTMLButtonElement;
const moveTo = (name: string) =>
    screen.getByRole('button', {
        name: 'Pindahkan yang dicentang ke ' + name,
    }) as HTMLButtonElement;
const saveButton = () =>
    screen.getByRole('button', { name: 'Simpan jadwal' }) as HTMLButtonElement;
const showButton = () =>
    screen.getByRole('button', { name: 'Tampilkan' }) as HTMLButtonElement;

function moveEmployee(name: string, target: string) {
    fireEvent.click(pick(name));
    fireEvent.click(moveTo(target));
}

describe('ShiftRosterPlanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.save.mockResolvedValue({
            success: true,
            data: { total: 3, created: 1, updated: 0, removed: 0, moved: 0 },
        });
    });

    afterEach(cleanup);

    it('lays employees out in a column per shift plus one for those not yet scheduled', () => {
        renderPlanner();

        expect(within(column('Belum diatur')).getByText(/Budi/)).toBeTruthy();
        expect(within(column('Belum diatur')).getByText(/Citra/)).toBeTruthy();
        expect(within(column('Pagi')).getByText(/Ali/)).toBeTruthy();
        expect(within(column('Sore')).queryByText(/Ali|Budi|Citra|Dewi/)).toBeNull();
        expect(within(column('Malam')).getByText(/Dewi/)).toBeTruthy();
        expect(within(column('Pagi')).getByText(/07:00–15:00 · 1 karyawan/)).toBeTruthy();
        expect(within(column('Belum diatur')).getByText(/2 karyawan/)).toBeTruthy();
        expect(within(column('Belum diatur')).getByText('Shift sekarang: Kantor')).toBeTruthy();
        expect(within(column('Pagi')).queryByText(/Shift sekarang/)).toBeNull();
        expect(screen.getByLabelText('Dari')).toHaveProperty('value', '2026-12-21');
        expect(screen.getByLabelText('Sampai')).toHaveProperty('value', '2026-12-27');
        expect(saveButton().disabled).toBe(true);
    });

    it('moves the ticked employees into the chosen shift and marks the change as unsaved', () => {
        renderPlanner();

        fireEvent.click(pick('Budi'));
        fireEvent.click(pick('Citra'));
        fireEvent.click(moveTo('Sore'));

        expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();
        expect(within(column('Sore')).getByText(/Citra/)).toBeTruthy();
        expect(within(column('Belum diatur')).queryByText(/Budi|Citra/)).toBeNull();
        expect(within(column('Sore')).getByText(/2 karyawan/)).toBeTruthy();
        expect(screen.getByRole('status').textContent).toBe(
            'Ada perubahan yang belum disimpan',
        );
        expect(saveButton().disabled).toBe(false);
        expect(pick('Budi').getAttribute('aria-checked')).toBe('false');
    });

    it('moves an employee back to not-yet-scheduled and drops the unsaved mark when the change is undone', () => {
        renderPlanner();

        moveEmployee('Ali', 'Belum diatur');
        expect(within(column('Belum diatur')).getByText(/Ali/)).toBeTruthy();
        expect(saveButton().disabled).toBe(false);

        moveEmployee('Ali', 'Pagi');
        expect(saveButton().disabled).toBe(true);
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('keeps the move buttons off until someone is ticked', () => {
        renderPlanner();

        expect(moveTo('Pagi').disabled).toBe(true);
        fireEvent.click(pick('Budi'));
        expect(moveTo('Pagi').disabled).toBe(false);
    });

    it('filters every column by name or code and ticks only what is shown', () => {
        renderPlanner();

        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: 'bor-3' },
        });
        expect(screen.queryByText(/Budi/)).toBeNull();
        expect(screen.queryByText(/Ali/)).toBeNull();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'Centang semua yang tampil di Belum diatur',
            }),
        );
        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: '' },
        });

        expect(pick('Citra').getAttribute('aria-checked')).toBe('true');
        expect(pick('Budi').getAttribute('aria-checked')).toBe('false');
    });

    it('still moves a ticked employee that the search has hidden', () => {
        renderPlanner();

        fireEvent.click(pick('Budi'));
        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: 'ali' },
        });
        fireEvent.click(moveTo('Sore'));
        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: '' },
        });

        expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();
    });

    it('unticks the column when all shown employees are already ticked', () => {
        renderPlanner();
        const tickAll = () =>
            fireEvent.click(
                screen.getByRole('button', {
                    name: 'Centang semua yang tampil di Belum diatur',
                }),
            );

        tickAll();
        expect(pick('Budi').getAttribute('aria-checked')).toBe('true');
        expect(pick('Citra').getAttribute('aria-checked')).toBe('true');
        tickAll();

        expect(pick('Budi').getAttribute('aria-checked')).toBe('false');
    });

    it('saves the loaded period with the employees of each shift and reports a summary', async () => {
        mocks.save.mockResolvedValue({
            success: true,
            data: { total: 4, created: 2, updated: 0, removed: 1, moved: 2 },
        });
        renderPlanner();

        moveEmployee('Budi', 'Sore');
        moveEmployee('Citra', 'Pagi');
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                from: '2026-12-21',
                to: '2026-12-27',
                groups: [
                    { workShiftId: 's-pagi', employeeIds: ['e-1', 'e-3'] },
                    { workShiftId: 's-sore', employeeIds: ['e-2'] },
                    { workShiftId: 's-malam', employeeIds: ['e-4'] },
                ],
            }),
        );
        await waitFor(() =>
            expect(mocks.toastSuccess).toHaveBeenCalledWith(
                'Jadwal shift disimpan: 4 karyawan terjadwal, 1 baris lama dihapus, 2 baris lama digeser',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(true));
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('omits shifts without employees from the saved groups', async () => {
        renderPlanner();

        moveEmployee('Dewi', 'Belum diatur');
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                from: '2026-12-21',
                to: '2026-12-27',
                groups: [{ workShiftId: 's-pagi', employeeIds: ['e-1'] }],
            }),
        );
    });

    it('shows the server error and keeps the changes pending when saving fails', async () => {
        mocks.save.mockResolvedValue({
            success: false,
            error: 'Shift nonaktif tidak bisa dipakai di jadwal: Sore',
        });
        renderPlanner();

        moveEmployee('Budi', 'Sore');
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith(
                'Shift nonaktif tidak bisa dipakai di jadwal: Sore',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(false));
        expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('is read-only for a user who may not edit', () => {
        renderPlanner({ canEdit: false });

        expect(saveButton().disabled).toBe(true);
        expect(pick('Budi').disabled).toBe(true);
        expect(moveTo('Sore').disabled).toBe(true);
    });

    it('loads another period with Tampilkan and replaces the columns', async () => {
        mocks.load.mockResolvedValue({
            success: true,
            data: {
                shifts: ROSTER.shifts,
                employees: [
                    { id: 'e-9', code: 'EMP-9', name: 'Eko', rosterShiftId: 's-sore', currentShiftName: 'Sore' },
                ],
                canEdit: true,
            },
        });
        renderPlanner();

        fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-12-28' } });
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2027-01-03' } });
        fireEvent.click(showButton());

        await waitFor(() =>
            expect(mocks.load).toHaveBeenCalledWith('2026-12-28', '2027-01-03'),
        );
        await waitFor(() =>
            expect(within(column('Sore')).getByText(/Eko/)).toBeTruthy(),
        );
        expect(screen.queryByText(/Budi/)).toBeNull();

        moveEmployee('Eko', 'Pagi');
        fireEvent.click(saveButton());
        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                from: '2026-12-28',
                to: '2027-01-03',
                groups: [{ workShiftId: 's-pagi', employeeIds: ['e-9'] }],
            }),
        );
    });

    it('does not let the schedule be saved for dates that were typed but not loaded', () => {
        renderPlanner();

        moveEmployee('Budi', 'Sore');
        expect(saveButton().disabled).toBe(false);
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-31' } });

        expect(saveButton().disabled).toBe(true);
        expect(screen.getByText(/Tekan Tampilkan/)).toBeTruthy();
    });

    it('asks before discarding unsaved changes when switching period', async () => {
        const confirm = vi.spyOn(window, 'confirm');
        mocks.load.mockResolvedValue({
            success: true,
            data: { shifts: ROSTER.shifts, employees: [], canEdit: true },
        });
        renderPlanner();
        moveEmployee('Budi', 'Sore');
        fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-12-28' } });
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2027-01-03' } });

        confirm.mockReturnValueOnce(false);
        fireEvent.click(showButton());
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(mocks.load).not.toHaveBeenCalled();

        confirm.mockReturnValueOnce(true);
        fireEvent.click(showButton());
        await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
        confirm.mockRestore();
    });

    it('does not ask when there is nothing to discard and reports a failed load', async () => {
        const confirm = vi.spyOn(window, 'confirm');
        mocks.load.mockResolvedValue({
            success: false,
            error: 'Tanggal sampai tidak boleh sebelum tanggal dari',
        });
        renderPlanner();

        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-01' } });
        fireEvent.click(showButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith(
                'Tanggal sampai tidak boleh sebelum tanggal dari',
            ),
        );
        expect(confirm).not.toHaveBeenCalled();
        expect(within(column('Pagi')).getByText(/Ali/)).toBeTruthy();
        confirm.mockRestore();
    });

    it('explains how the period schedule relates to the fixed shift', () => {
        renderPlanner();

        expect(screen.getByText(/menimpa shift tetap/)).toBeTruthy();
        expect(screen.getByText(/kembali ke shift tetapnya/)).toBeTruthy();
    });

    it('says so when there is no active employee', () => {
        renderPlanner({ initialRoster: { ...ROSTER, employees: [] } });

        expect(screen.getByText('Belum ada karyawan aktif.')).toBeTruthy();
    });
});
