// @vitest-environment jsdom

import {
    render,
    screen,
    fireEvent,
    waitFor,
    act,
} from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { toast } from 'sonner';
import {
    addAttendanceAction,
    getAttendanceEntryOptions,
} from '@/actions/hrd/attendance-entry';
import { AddAttendanceDialog } from '../AddAttendanceDialog';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/actions/hrd/attendance-entry', () => ({
    addAttendanceAction: vi.fn(),
    getAttendanceEntryOptions: vi.fn(),
}));

const SHIFTS = [
    { id: 's1', name: 'Pagi', startTime: '07:00', endTime: '15:00', status: 'ACTIVE' },
    { id: 's2', name: 'Malam', startTime: '22:00', endTime: '06:00', status: 'ACTIVE' },
    { id: 's3', name: 'Lama', startTime: '01:00', endTime: '02:00', status: 'INACTIVE' },
];
const BUDI = { employeeId: 'e1', name: 'Budi Contoh', code: 'E001', assignedShiftId: 's1' };
const SITI = { employeeId: 'e2', name: 'Siti Contoh', code: 'E002', assignedShiftId: 's2' };

const ok = (data: unknown) => ({ success: true, data }) as never;
const fail = (error: string) => ({ success: false, error }) as never;

function setup(
    request: React.ComponentProps<typeof AddAttendanceDialog>['request'] = {
        workDate: '2026-11-10',
        employee: null,
    },
) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(
        <AddAttendanceDialog
            request={request}
            shifts={SHIFTS}
            onClose={onClose}
            onSaved={onSaved}
        />,
    );
    return { onClose, onSaved };
}

const field = (label: string) =>
    screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });
const saveButton = () =>
    screen.getByRole('button', {
        name: /Simpan kehadiran|Menyimpan/,
    }) as HTMLButtonElement;

async function pickEmployee(name: string) {
    const search = screen.getByPlaceholderText('Ketik nama karyawan');
    await waitFor(() =>
        expect((search as HTMLInputElement).disabled).toBe(false),
    );
    fireEvent.change(search, { target: { value: name } });
    fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAttendanceEntryOptions).mockResolvedValue(ok([BUDI, SITI]));
    vi.mocked(addAttendanceAction).mockResolvedValue(
        ok({ id: 'rec-1', workDate: '2026-11-10' }),
    );
});

describe('AddAttendanceDialog — isian', () => {
    it('tidak tampil dan tidak memuat apa pun tanpa permintaan', () => {
        setup(null);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(getAttendanceEntryOptions).not.toHaveBeenCalled();
    });

    it('memilih karyawan mengisi shift penugasan dan jamnya', async () => {
        setup();

        await pickEmployee('Budi Contoh');

        expect(getAttendanceEntryOptions).toHaveBeenCalledWith('2026-11-10');
        expect(field('Shift').value).toBe('s1');
        expect(field('Jam masuk').value).toBe('07:00');
        expect(field('Jam pulang').value).toBe('15:00');
        expect(screen.getByText(/Lama di tempat kerja: 8 jam/)).toBeTruthy();
        expect(screen.queryByText(/hari berikutnya/)).toBeNull();
        expect(
            screen.getByText(/Gaji mingguan di tanggal itu ikut berubah/),
        ).toBeTruthy();
        expect(
            screen.getByText(/Slip bulanan yang sudah dibuat tidak berubah/),
        ).toBeTruthy();
    });

    it('menyebut pulang hari berikutnya untuk shift lewat tengah malam', async () => {
        setup();

        await pickEmployee('Siti Contoh');

        expect(screen.getByText(/pulang hari berikutnya/)).toBeTruthy();
    });

    it('memilih shift mengisi jam dan hanya menawarkan shift aktif', async () => {
        setup();
        await pickEmployee('Budi Contoh');

        type('Shift', 's2');

        expect(field('Jam masuk').value).toBe('22:00');
        expect(field('Jam pulang').value).toBe('06:00');
        const labels = Array.from(
            (screen.getByLabelText('Shift') as HTMLSelectElement).options,
        ).map((o) => o.textContent);
        expect(labels.join('|')).not.toContain('Lama');
    });

    it('karyawan dari daftar belum absen langsung terisi', () => {
        setup({ workDate: '2026-11-10', employee: BUDI });

        expect(screen.getByText('Budi Contoh')).toBeTruthy();
        expect(field('Shift').value).toBe('s1');
        expect(field('Jam masuk').value).toBe('07:00');
    });
});

describe('AddAttendanceDialog — jam shift rusak', () => {
    it('tidak menjatuhkan dialog bila jam shift tidak berformat HH:MM', () => {
        render(
            <AddAttendanceDialog
                request={{ workDate: '2026-11-10', employee: BUDI }}
                shifts={[{ ...SHIFTS[0], startTime: '7:00' }]}
                onClose={vi.fn()}
                onSaved={vi.fn()}
            />,
        );

        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(screen.queryByText(/Lama di tempat kerja/)).toBeNull();
    });
});

describe('AddAttendanceDialog — memuat karyawan', () => {
    it('menampilkan galat dengan tombol coba lagi', async () => {
        vi.mocked(getAttendanceEntryOptions)
            .mockResolvedValueOnce(fail('Gagal memuat'))
            .mockResolvedValue(ok([BUDI]));
        setup();

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('Gagal memuat');
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));

        await pickEmployee('Budi Contoh');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('galat jaringan juga menawarkan coba lagi', async () => {
        vi.mocked(getAttendanceEntryOptions).mockRejectedValue(new Error('x'));
        setup();

        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeTruthy();
    });

    it('mengabaikan respons usang setelah tanggal diganti', async () => {
        let resolveOld: (value: never) => void = () => {};
        vi.mocked(getAttendanceEntryOptions)
            .mockImplementationOnce(
                () => new Promise((resolve) => (resolveOld = resolve)),
            )
            .mockResolvedValue(ok([SITI]));
        setup();

        type('Tanggal', '2026-11-09');
        await waitFor(() =>
            expect(getAttendanceEntryOptions).toHaveBeenLastCalledWith(
                '2026-11-09',
            ),
        );
        await act(async () => resolveOld(ok([BUDI])));

        const search = screen.getByPlaceholderText('Ketik nama karyawan');
        fireEvent.change(search, { target: { value: 'Contoh' } });
        expect(screen.queryByRole('option', { name: /Budi/ })).toBeNull();
        expect(screen.getByRole('option', { name: /Siti/ })).toBeTruthy();
    });

    it('menahan simpan bila karyawan tidak ada pada tanggal baru', async () => {
        vi.mocked(getAttendanceEntryOptions)
            .mockResolvedValueOnce(ok([BUDI]))
            .mockResolvedValue(ok([SITI]));
        setup();
        await pickEmployee('Budi Contoh');
        type('Alasan', 'Lupa absen');

        type('Tanggal', '2026-11-09');

        expect(
            await screen.findByText(/belum bergabung atau tidak aktif/),
        ).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
    });
});

describe('AddAttendanceDialog — simpan', () => {
    async function fillForm() {
        await pickEmployee('Budi Contoh');
        type('Alasan', 'Lupa absen');
    }

    it('tombol simpan baru aktif setelah alasan diisi', async () => {
        setup();
        await pickEmployee('Budi Contoh');

        expect(saveButton().disabled).toBe(true);
        type('Alasan', 'Lupa absen');

        expect(saveButton().disabled).toBe(false);
    });

    it('mengirim isian lalu memberi tahu pemanggil', async () => {
        const { onSaved, onClose } = setup();
        await fillForm();

        fireEvent.click(saveButton());

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(addAttendanceAction).toHaveBeenCalledWith({
            employeeId: 'e1',
            workDate: '2026-11-10',
            workShiftId: 's1',
            clockIn: '07:00',
            clockOut: '15:00',
            reason: 'Lupa absen',
        });
        expect(toast.success).toHaveBeenCalledWith(
            expect.stringContaining('Budi Contoh'),
        );
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('galat server tampil di dialog dan isian tetap', async () => {
        vi.mocked(addAttendanceAction).mockResolvedValue(
            fail('Kehadiran shift ini sudah ada'),
        );
        const { onSaved, onClose } = setup();
        await fillForm();

        fireEvent.click(saveButton());

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('sudah ada');
        expect(field('Alasan').value).toBe('Lupa absen');
        expect(field('Jam masuk').value).toBe('07:00');
        expect(screen.getByText('Budi Contoh')).toBeTruthy();
        expect(onSaved).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('galat jaringan memakai pesan cadangan', async () => {
        vi.mocked(addAttendanceAction).mockRejectedValue(new Error('x'));
        setup();
        await fillForm();

        fireEvent.click(saveButton());

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('Gagal menambah kehadiran');
    });

    it('klik ganda hanya mengirim sekali', async () => {
        vi.mocked(addAttendanceAction).mockImplementation(
            () => new Promise(() => {}),
        );
        setup();
        await fillForm();

        const button = saveButton();
        fireEvent.click(button);
        fireEvent.click(button);

        expect(addAttendanceAction).toHaveBeenCalledTimes(1);
        expect(saveButton().disabled).toBe(true);
    });
});
