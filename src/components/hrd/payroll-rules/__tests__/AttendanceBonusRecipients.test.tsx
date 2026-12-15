// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceBonusCandidate } from '@/services/hrd/weekly-payroll-policy-reader';

const mocks = vi.hoisted(() => ({
    save: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/payroll-rules', () => ({
    saveAttendanceBonusRecipients: (...a: unknown[]) => mocks.save(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { AttendanceBonusRecipients } from '../AttendanceBonusRecipients';

const CANDIDATES: AttendanceBonusCandidate[] = [
    { employeeId: 'e-1', code: 'EMP-1', name: 'Ali', payType: 'DAILY', isRecipient: true, amount: null },
    { employeeId: 'e-2', code: 'EMP-2', name: 'Budi', payType: 'DAILY', isRecipient: false, amount: null },
    { employeeId: 'e-3', code: 'BOR-3', name: 'Citra', payType: 'PIECE', isRecipient: true, amount: 60000 },
];

function renderList(
    props: Partial<Parameters<typeof AttendanceBonusRecipients>[0]> = {},
) {
    render(
        <AttendanceBonusRecipients
            initialCandidates={CANDIDATES}
            defaultAmount={50000}
            isBonusEnabled
            canEdit
            {...props}
        />,
    );
}

const tick = (name: string) =>
    screen.getByRole('checkbox', {
        name: 'Penerima premi hadir: ' + name,
    }) as HTMLButtonElement;
const amountOf = (name: string) =>
    screen.getByLabelText('Nominal khusus premi hadir ' + name) as HTMLInputElement;
const saveButton = () =>
    screen.getByRole('button', { name: 'Simpan penerima' }) as HTMLButtonElement;

function typeAmount(name: string, text: string) {
    const input = amountOf(name);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
}

describe('AttendanceBonusRecipients', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.save.mockResolvedValue({
            success: true,
            data: { total: 2, added: 1, removed: 0, changed: 0 },
        });
    });

    afterEach(cleanup);

    it('lists weekly-paid employees with their scheme and current choice', () => {
        renderList();

        expect(screen.getAllByText('Harian')).toHaveLength(2);
        expect(screen.getByText('Borongan')).toBeTruthy();
        expect(tick('Ali').getAttribute('aria-checked')).toBe('true');
        expect(tick('Budi').getAttribute('aria-checked')).toBe('false');
        expect(amountOf('Citra').value).toBe('60.000');
        expect(amountOf('Budi').disabled).toBe(true);
        expect(
            screen.getByText('2 dari 3 karyawan menerima premi'),
        ).toBeTruthy();
        expect(screen.getByText(/Rp 50\.000 per minggu/)).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
    });

    it('saves the ticked employees, with a personal amount where given', async () => {
        renderList();

        fireEvent.click(tick('Budi'));
        typeAmount('Budi', '75000');
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                recipients: [
                    { employeeId: 'e-1', amount: null },
                    { employeeId: 'e-2', amount: 75000 },
                    { employeeId: 'e-3', amount: 60000 },
                ],
            }),
        );
        await waitFor(() =>
            expect(mocks.toastSuccess).toHaveBeenCalledWith(
                'Penerima premi hadir disimpan (3 karyawan)',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(true));
    });

    it('drops the personal amount when an employee is unticked', async () => {
        renderList();

        fireEvent.click(tick('Citra'));
        fireEvent.click(tick('Citra'));
        expect(amountOf('Citra').value).toBe('');
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                recipients: [
                    { employeeId: 'e-1', amount: null },
                    { employeeId: 'e-3', amount: null },
                ],
            }),
        );
    });

    it.each(['', '0'])(
        'treats a personal amount of %j as the standard amount',
        async (text) => {
            renderList();

            typeAmount('Citra', text);
            fireEvent.click(saveButton());

            await waitFor(() =>
                expect(mocks.save).toHaveBeenCalledWith({
                    recipients: [
                        { employeeId: 'e-1', amount: null },
                        { employeeId: 'e-3', amount: null },
                    ],
                }),
            );
        },
    );

    it('ticks or unticks only the employees shown by the search', () => {
        renderList();

        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: 'bud' },
        });
        expect(screen.queryByText('Ali')).toBeNull();
        fireEvent.click(
            screen.getByRole('button', { name: 'Centang semua yang tampil' }),
        );
        expect(
            screen.getByText('3 dari 3 karyawan menerima premi'),
        ).toBeTruthy();

        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: 'bor-3' },
        });
        fireEvent.click(
            screen.getByRole('button', { name: 'Hapus centang yang tampil' }),
        );
        expect(
            screen.getByText('2 dari 3 karyawan menerima premi'),
        ).toBeTruthy();

        fireEvent.change(screen.getByLabelText('Cari karyawan'), {
            target: { value: 'zzz' },
        });
        expect(screen.getByText('Tidak ada karyawan yang cocok')).toBeTruthy();
    });

    it('reports a failed save and keeps the changes pending', async () => {
        mocks.save.mockResolvedValue({
            success: false,
            error: 'Karyawan bulanan tidak menerima premi hadir mingguan: Dedi',
        });
        renderList();

        fireEvent.click(tick('Budi'));
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith(
                'Karyawan bulanan tidak menerima premi hadir mingguan: Dedi',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(false));
        expect(tick('Budi').getAttribute('aria-checked')).toBe('true');
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('is read-only for a user who may not change the rules', () => {
        renderList({ canEdit: false });

        expect(
            screen.queryByRole('button', { name: 'Simpan penerima' }),
        ).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'Centang semua yang tampil' }),
        ).toBeNull();
        expect(tick('Budi').disabled).toBe(true);
        expect(amountOf('Citra').disabled).toBe(true);
    });

    it('explains that the list is unused while premi hadir is off', () => {
        renderList({ isBonusEnabled: false });

        expect(screen.getByText(/Premi hadir belum aktif/)).toBeTruthy();
    });

    it('says so when there is no weekly-paid employee', () => {
        renderList({ initialCandidates: [] });

        expect(
            screen.getByText(
                'Belum ada karyawan harian atau borongan yang aktif.',
            ),
        ).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });
});
