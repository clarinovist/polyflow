// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    refresh: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('sonner', () => ({
    toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('@/actions/hrd/company-holidays', () => ({
    createCompanyHoliday: mocks.create,
    updateCompanyHoliday: mocks.update,
    deleteCompanyHoliday: mocks.remove,
}));

import {
    CompanyHolidaysManager,
    type HolidayRow,
} from '../CompanyHolidaysManager';

const TODAY = '2026-11-11';
const PAST_NOTE = /Slip gaji minggu itu ikut dihitung ulang/;

const employees = [
    { id: 'emp-1', code: 'K-001', name: 'Ani' },
    { id: 'emp-2', code: 'K-002', name: 'Anto' },
    { id: 'emp-3', code: 'K-003', name: 'Budi' },
];

const holiday: HolidayRow = {
    id: 'hol-1',
    date: '2026-11-20',
    name: 'Cuti Bersama',
    isPaid: true,
    employees: [
        { id: 'emp-3', code: 'K-003', name: 'Budi', isActive: true },
        { id: 'emp-9', code: 'K-009', name: 'Citra', isActive: false },
    ],
};

function renderManager(
    props: Partial<Parameters<typeof CompanyHolidaysManager>[0]> = {},
) {
    render(
        <CompanyHolidaysManager
            holidays={[holiday]}
            employees={employees}
            today={TODAY}
            canEdit
            {...props}
        />,
    );
}

const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
const box = (name: RegExp) => screen.getByRole('checkbox', { name });
const isChecked = (name: RegExp) =>
    box(name).getAttribute('aria-checked') === 'true';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ success: true, data: { id: 'x' } });
    mocks.update.mockResolvedValue({ success: true, data: { id: 'hol-1' } });
    mocks.remove.mockResolvedValue({ success: true, data: { id: 'hol-1' } });
});
afterEach(cleanup);

describe('list', () => {
    it('shows date, name, pay choice, count and the names', () => {
        renderManager();

        const item = screen.getByRole('listitem', { name: 'Cuti Bersama' });
        expect(item.textContent).toContain('20 Nov 2026');
        expect(item.textContent).toContain('Dibayar');
        expect(item.textContent).toContain('2 karyawan');
        expect(within(item).getByText('Budi')).toBeTruthy();
        expect(item.textContent).toContain('nonaktif');
    });

    it('explains attendance on a holiday and links to the pay rules', () => {
        renderManager();

        expect(
            screen.getByText(/tetap absen masuk di tanggal libur dibayar upah kerja biasa/),
        ).toBeTruthy();
        expect(
            screen.getByRole('link', { name: 'Aturan Gaji Mingguan' }).getAttribute('href'),
        ).toBe('/hrd/payroll/rules');
    });

    it('shows an empty state', () => {
        renderManager({ holidays: [] });

        expect(screen.getByText('Belum ada libur yang dicatat.')).toBeTruthy();
    });

    it('is view only without edit access', () => {
        renderManager({ canEdit: false });

        expect(screen.queryByRole('button', { name: /Catat libur/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Ubah/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Hapus/ })).toBeNull();
        expect(screen.getByText('Cuti Bersama')).toBeTruthy();
    });
});

describe('record dialog', () => {
    it('selects and clears only the search results', () => {
        renderManager();
        click(/Catat libur/);
        fireEvent.click(box(/Budi/));

        type('Cari karyawan', 'an');
        click('Pilih semua');

        expect(screen.getByText('3 karyawan dipilih')).toBeTruthy();
        type('Cari karyawan', 'ani');
        click('Kosongkan');
        type('Cari karyawan', '');
        expect(isChecked(/Ani/)).toBe(false);
        expect(isChecked(/Anto/)).toBe(true);
        expect(isChecked(/Budi/)).toBe(true);
        expect(screen.getByText('2 karyawan dipilih')).toBeTruthy();
    });

    it('searches by code and says when nothing matches', () => {
        renderManager();
        click(/Catat libur/);

        type('Cari karyawan', 'k-003');
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        type('Cari karyawan', 'zzz');
        expect(screen.getByText('Tidak ada karyawan yang cocok.')).toBeTruthy();
    });

    it('lists what is missing and does not save', () => {
        renderManager();
        click(/Catat libur/);

        click('Simpan');

        expect(screen.getByText('Isi tanggal libur.')).toBeTruthy();
        expect(screen.getByText('Isi nama libur.')).toBeTruthy();
        expect(screen.getByText('Pilih minimal satu karyawan.')).toBeTruthy();
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it('saves an unpaid holiday by default', async () => {
        renderManager();
        click(/Catat libur/);
        expect(screen.getByText('berlaku untuk karyawan harian')).toBeTruthy();

        type('Tanggal', '2026-11-25');
        type('Nama libur', '  Libur Pabrik  ');
        fireEvent.click(box(/Ani/));
        click('Simpan');

        await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
        expect(mocks.create).toHaveBeenCalledWith({
            date: '2026-11-25',
            name: 'Libur Pabrik',
            isPaid: false,
            employeeIds: ['emp-1'],
        });
    });

    it('notes that past dates recalculate slips', () => {
        renderManager();
        click(/Catat libur/);

        type('Tanggal', '2026-11-25');
        expect(screen.queryByText(PAST_NOTE)).toBeNull();
        type('Tanggal', '2026-11-04');
        expect(screen.getByText(PAST_NOTE)).toBeTruthy();
    });

    it('keeps recorded inactive employees when editing', async () => {
        renderManager();
        click('Ubah Cuti Bersama');

        expect(isChecked(/Citra/)).toBe(true);
        fireEvent.click(screen.getByRole('radio', { name: 'Tidak dibayar' }));
        click('Simpan');

        await waitFor(() => expect(mocks.update).toHaveBeenCalled());
        expect(mocks.update).toHaveBeenCalledWith('hol-1', {
            date: '2026-11-20',
            name: 'Cuti Bersama',
            isPaid: false,
            employeeIds: ['emp-3', 'emp-9'],
        });
    });

    it('keeps the dialog open and shows the server message on failure', async () => {
        mocks.update.mockResolvedValue({ success: false, error: 'Bentrok' });
        renderManager();
        click('Ubah Cuti Bersama');

        click('Simpan');

        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('Bentrok'));
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it('reports a request that never reached the server', async () => {
        mocks.update.mockRejectedValue(new Error('offline'));
        renderManager();
        click('Ubah Cuti Bersama');

        click('Simpan');

        await waitFor(() => expect(mocks.error).toHaveBeenCalled());
        expect(screen.getByRole('dialog')).toBeTruthy();
    });
});

describe('delete', () => {
    it('asks for confirmation before deleting', async () => {
        renderManager({ today: '2026-11-30' });

        click('Hapus Cuti Bersama');

        expect(mocks.remove).not.toHaveBeenCalled();
        expect(screen.getByText(PAST_NOTE)).toBeTruthy();
        click('Ya, hapus');
        await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
        expect(mocks.remove).toHaveBeenCalledWith('hol-1');
    });
});
