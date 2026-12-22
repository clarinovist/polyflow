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
import type {
    ShiftRoster,
    ShiftRosterImpact,
} from '@/services/hrd/shift-roster-service';

const mocks = vi.hoisted(() => ({
    load: vi.fn(),
    preview: vi.fn(),
    save: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/shift-roster', () => ({
    getShiftRoster: (...a: unknown[]) => mocks.load(...a),
    previewShiftRoster: (...a: unknown[]) => mocks.preview(...a),
    saveShiftRosterAction: (...a: unknown[]) => mocks.save(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { ShiftRosterPlanner } from '../ShiftRosterPlanner';

const NO_FLAGS = {
    currentShiftPeriod: null,
    hasInactiveShift: false,
    hasOtherPeriodSchedule: false,
};

const ROSTER: ShiftRoster = {
    shifts: [
        { id: 's-pagi', name: 'Pagi', startTime: '07:00', endTime: '15:00' },
        { id: 's-sore', name: 'Sore', startTime: '15:00', endTime: '23:00' },
        { id: 's-malam', name: 'Malam', startTime: '23:00', endTime: '07:00' },
    ],
    employees: [
        { ...NO_FLAGS, id: 'e-1', code: 'EMP-1', name: 'Ali', rosterShiftId: 's-pagi', currentShiftName: 'Pagi' },
        { ...NO_FLAGS, id: 'e-2', code: 'EMP-2', name: 'Budi', rosterShiftId: null, currentShiftName: 'Kantor' },
        { ...NO_FLAGS, id: 'e-3', code: 'BOR-3', name: 'Citra', rosterShiftId: null, currentShiftName: null },
        { ...NO_FLAGS, id: 'e-4', code: 'EMP-4', name: 'Dewi', rosterShiftId: 's-malam', currentShiftName: 'Malam' },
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

const SAVED = {
    total: 3,
    created: 1,
    updated: 0,
    removed: 0,
    removedOtherPeriod: 0,
    moved: 0,
};
const NO_IMPACT = {
    impacts: [] as ShiftRosterImpact[],
    removedCount: 0,
    shortenedCount: 0,
    hiddenCount: 0,
};

function impact(
    name: string,
    overrides: Partial<ShiftRosterImpact> = {},
): ShiftRosterImpact {
    return {
        kind: 'REMOVED',
        employeeId: `id-${name}`,
        employeeCode: 'EMP-X',
        employeeName: name,
        shiftName: 'Sore',
        from: '2026-12-22',
        to: '2026-12-24',
        newFrom: null,
        ...overrides,
    };
}

function previewWith(impacts: ShiftRosterImpact[]) {
    return {
        success: true,
        data: {
            impacts,
            removedCount: impacts.filter((i) => i.kind === 'REMOVED').length,
            shortenedCount: impacts.filter((i) => i.kind === 'RESTARTED').length,
            hiddenCount: 0,
        },
    };
}

describe('ShiftRosterPlanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.save.mockResolvedValue({
            success: true,
            data: SAVED,
        });
        mocks.preview.mockResolvedValue({ success: true, data: NO_IMPACT });
    });

    afterEach(cleanup);

    it('lays employees out in a column per shift plus one for those not yet scheduled', () => {
        renderPlanner();

        expect(within(column('Tanpa jadwal periode ini')).getByText(/Budi/)).toBeTruthy();
        expect(within(column('Tanpa jadwal periode ini')).getByText(/Citra/)).toBeTruthy();
        expect(within(column('Pagi')).getByText(/Ali/)).toBeTruthy();
        expect(within(column('Sore')).queryByText(/Ali|Budi|Citra|Dewi/)).toBeNull();
        expect(within(column('Malam')).getByText(/Dewi/)).toBeTruthy();
        expect(within(column('Pagi')).getByText(/07:00–15:00 · 1 karyawan/)).toBeTruthy();
        expect(within(column('Tanpa jadwal periode ini')).getByText(/2 karyawan/)).toBeTruthy();
        expect(within(column('Tanpa jadwal periode ini')).getByText('Shift sekarang: Kantor (shift tetap)')).toBeTruthy();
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
        expect(within(column('Tanpa jadwal periode ini')).queryByText(/Budi|Citra/)).toBeNull();
        expect(within(column('Sore')).getByText(/2 karyawan/)).toBeTruthy();
        expect(screen.getByRole('status').textContent).toBe(
            'Ada perubahan yang belum disimpan',
        );
        expect(saveButton().disabled).toBe(false);
        expect(pick('Budi').getAttribute('aria-checked')).toBe('false');
    });

    it('moves an employee back to not-yet-scheduled and drops the unsaved mark when the change is undone', () => {
        renderPlanner();

        moveEmployee('Ali', 'Tanpa jadwal periode ini');
        expect(within(column('Tanpa jadwal periode ini')).getByText(/Ali/)).toBeTruthy();
        expect(saveButton().disabled).toBe(false);

        moveEmployee('Ali', 'Pagi');
        expect(saveButton().disabled).toBe(true);
        expect(screen.queryByText('Ada perubahan yang belum disimpan')).toBeNull();
        expect(screen.getByRole('status').textContent).toBe(
            'Belum ada perubahan untuk disimpan',
        );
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
                name: 'Centang semua yang tampil di Tanpa jadwal periode ini',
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
                    name: 'Centang semua yang tampil di Tanpa jadwal periode ini',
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
            data: {
                total: 4,
                created: 2,
                updated: 0,
                removed: 1,
                removedOtherPeriod: 1,
                moved: 2,
            },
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
                'Jadwal tersimpan. 1 jadwal periode lain dihapus, 2 dipersingkat.',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(true));
        expect(screen.queryByText('Ada perubahan yang belum disimpan')).toBeNull();
    });

    it('omits shifts without employees from the saved groups', async () => {
        renderPlanner();

        moveEmployee('Dewi', 'Tanpa jadwal periode ini');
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
                    { ...NO_FLAGS, id: 'e-9', code: 'EMP-9', name: 'Eko', rosterShiftId: 's-sore', currentShiftName: 'Sore' },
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
        mocks.load.mockResolvedValue({
            success: true,
            data: { shifts: ROSTER.shifts, employees: [], canEdit: true },
        });
        renderPlanner();
        moveEmployee('Budi', 'Sore');
        fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-12-28' } });
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2027-01-03' } });

        fireEvent.click(showButton());
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog.textContent).toContain(
            'Perubahan jadwal periode ini belum disimpan. Ganti periode?',
        );
        fireEvent.click(within(dialog).getByRole('button', { name: 'Kembali ke halaman' }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(mocks.load).not.toHaveBeenCalled();
        expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();

        fireEvent.click(showButton());
        fireEvent.click(
            within(await screen.findByRole('alertdialog')).getByRole('button', {
                name: 'Buang perubahan',
            }),
        );
        await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
        expect(mocks.load).toHaveBeenCalledWith('2026-12-28', '2027-01-03');
    });

    it('does not ask when there is nothing to discard and reports a failed load', async () => {
        mocks.load.mockResolvedValue({
            success: false,
            error: 'Gagal memuat jadwal shift',
        });
        renderPlanner();

        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-31' } });
        fireEvent.click(showButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith('Gagal memuat jadwal shift'),
        );
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(within(column('Pagi')).getByText(/Ali/)).toBeTruthy();
    });

    it('warns under the date field and blocks Tampilkan when Sampai is before Dari', () => {
        renderPlanner();

        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-01' } });

        expect(
            screen.getByText('Tanggal sampai tidak boleh sebelum tanggal dari'),
        ).toBeTruthy();
        expect(screen.getByLabelText('Sampai').getAttribute('aria-invalid')).toBe('true');
        expect(showButton().disabled).toBe(true);

        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-28' } });
        expect(screen.queryByText('Tanggal sampai tidak boleh sebelum tanggal dari')).toBeNull();
        expect(showButton().disabled).toBe(false);
    });

    it('summarises the loaded period with its length above the columns', () => {
        renderPlanner();

        expect(screen.getByText('Jadwal yang ditampilkan: 21–27 Des 2026 (7 hari)')).toBeTruthy();
    });

    it('shows a read-only note at the save bar for a user who may not edit', () => {
        renderPlanner({ canEdit: false });

        expect(screen.getByRole('status').textContent).toBe(
            'Anda hanya bisa melihat jadwal. Perubahan dilakukan HRD.',
        );
    });

    it('gives the reason Simpan is off right at the bar when dates are typed but not loaded', () => {
        renderPlanner();
        moveEmployee('Budi', 'Sore');
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-31' } });

        expect(screen.getByRole('status').textContent).toBe(
            'Ada perubahan yang belum disimpan. Tekan Tampilkan dulu untuk memuat periode yang baru dipilih.',
        );
        expect(saveButton().disabled).toBe(true);
    });

    it('does not tell to press Tampilkan while the dates are reversed', () => {
        renderPlanner();
        moveEmployee('Budi', 'Sore');
        fireEvent.change(screen.getByLabelText('Sampai'), { target: { value: '2026-12-01' } });

        expect(screen.getByRole('status').textContent).toBe(
            'Perbaiki tanggal sampai dulu, lalu tekan Tampilkan',
        );
        expect(saveButton().disabled).toBe(true);
    });

    describe('selection counter', () => {
        const counter = () => screen.getByTestId('roster-selection-count').textContent;

        it('counts ticked employees and clears them with Hapus pilihan', () => {
            renderPlanner();
            expect(counter()).toBe('0 dipilih');
            expect(
                (screen.getByRole('button', { name: 'Hapus pilihan' }) as HTMLButtonElement).disabled,
            ).toBe(true);

            fireEvent.click(pick('Budi'));
            fireEvent.click(pick('Citra'));
            expect(counter()).toBe('2 dipilih');

            fireEvent.click(screen.getByRole('button', { name: 'Hapus pilihan' }));
            expect(counter()).toBe('0 dipilih');
            expect(pick('Budi').getAttribute('aria-checked')).toBe('false');
            expect(moveTo('Pagi').disabled).toBe(true);
        });

        it('tells how many ticked employees the search hides, and they still move', () => {
            renderPlanner();
            fireEvent.click(pick('Budi'));
            fireEvent.click(pick('Citra'));

            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'budi' } });
            expect(counter()).toBe('2 dipilih (1 tidak tampil karena pencarian)');

            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'ali' } });
            expect(counter()).toBe('2 dipilih (2 tidak tampil karena pencarian)');

            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: '' } });
            expect(counter()).toBe('2 dipilih');
        });

        it('keeps the selection while searching so ticking can continue across searches', () => {
            renderPlanner();
            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'budi' } });
            fireEvent.click(pick('Budi'));
            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'dewi' } });
            fireEvent.click(pick('Dewi'));

            expect(counter()).toBe('2 dipilih (1 tidak tampil karena pencarian)');
            fireEvent.click(moveTo('Sore'));
            fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: '' } });

            expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();
            expect(within(column('Sore')).getByText(/Dewi/)).toBeTruthy();
        });
    });

    describe('where the current shift comes from', () => {
        it('says fixed shift or period schedule and flags other schedules and inactive shifts', () => {
            renderPlanner({
                initialRoster: {
                    ...ROSTER,
                    employees: [
                        {
                            ...NO_FLAGS,
                            id: 'e-1',
                            code: 'EMP-1',
                            name: 'Ali',
                            rosterShiftId: null,
                            currentShiftName: 'Sore',
                            currentShiftPeriod: { from: '2027-01-01', to: '2027-01-07' },
                            hasOtherPeriodSchedule: true,
                        },
                        {
                            ...NO_FLAGS,
                            id: 'e-2',
                            code: 'EMP-2',
                            name: 'Budi',
                            rosterShiftId: null,
                            currentShiftName: 'Lama',
                            hasInactiveShift: true,
                        },
                    ],
                },
            });

            const unassigned = within(column('Tanpa jadwal periode ini'));
            expect(unassigned.getByText('Shift sekarang: Sore (jadwal 1–7 Jan)')).toBeTruthy();
            expect(unassigned.getByText('Shift sekarang: Lama (shift tetap)')).toBeTruthy();
            expect(unassigned.getAllByText('Ada jadwal periode lain')).toHaveLength(1);
            expect(unassigned.getAllByText('Jadwalnya memakai shift nonaktif')).toHaveLength(1);
        });
    });

    describe('preview before saving', () => {
        const saveWith = async () => {
            renderPlanner();
            moveEmployee('Budi', 'Sore');
            fireEvent.click(saveButton());
        };

        it('previews with the very payload it would save, then saves straight away when nothing is hidden', async () => {
            await saveWith();

            await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
            const payload = {
                from: '2026-12-21',
                to: '2026-12-27',
                groups: [
                    { workShiftId: 's-pagi', employeeIds: ['e-1'] },
                    { workShiftId: 's-sore', employeeIds: ['e-2'] },
                    { workShiftId: 's-malam', employeeIds: ['e-4'] },
                ],
            };
            expect(mocks.preview).toHaveBeenCalledWith(payload);
            expect(mocks.save).toHaveBeenCalledWith(payload);
            expect(screen.queryByRole('alertdialog')).toBeNull();
            expect(mocks.toastSuccess).toHaveBeenCalledWith('Jadwal tersimpan.');
        });

        it('asks first when other schedules would change, and saves only after Tetap simpan', async () => {
            mocks.preview.mockResolvedValue(
                previewWith([
                    impact('Citra'),
                    impact('Eko', {
                        kind: 'RESTARTED',
                        shiftName: 'Pagi',
                        from: '2026-12-23',
                        to: null,
                        newFrom: '2026-12-28',
                    }),
                ]),
            );
            await saveWith();

            const dialog = await screen.findByRole('alertdialog');
            expect(dialog.textContent).toContain('Simpan jadwal 21–27 Des?');
            expect(dialog.textContent).toContain('1 jadwal periode lain dihapus');
            expect(dialog.textContent).toContain('Citra');
            expect(dialog.textContent).toContain('Jadwal Sore 22–24 Des dihapus');
            expect(dialog.textContent).toContain('Eko');
            expect(dialog.textContent).toContain('Shift tetap Pagi (mulai 23 Des) dimulai ulang 28 Des');
            expect(mocks.save).not.toHaveBeenCalled();

            fireEvent.click(within(dialog).getByRole('button', { name: 'Tetap simpan' }));

            await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(saveButton().disabled).toBe(true));
        });

        it('does not save when the user cancels the dialog and keeps the pending changes', async () => {
            mocks.preview.mockResolvedValue(previewWith([impact('Citra')]));
            await saveWith();

            fireEvent.click(
                within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Batal' }),
            );

            await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
            expect(mocks.save).not.toHaveBeenCalled();
            expect(saveButton().disabled).toBe(false);
            expect(within(column('Sore')).getByText(/Budi/)).toBeTruthy();
        });

        it('lists at most ten rows and counts the rest', async () => {
            const many = Array.from({ length: 12 }, (_, i) => impact(`Karyawan ${i + 1}`));
            mocks.preview.mockResolvedValue(previewWith(many));
            await saveWith();

            const dialog = await screen.findByRole('alertdialog');
            expect(within(dialog).getAllByRole('listitem')).toHaveLength(11);
            expect(dialog.textContent).toContain('Karyawan 10');
            expect(dialog.textContent).not.toContain('Karyawan 11');
            expect(dialog.textContent).toContain('dan 2 lainnya');
        });

        it('reports what the save removed and shortened without jargon', async () => {
            mocks.preview.mockResolvedValue(previewWith([impact('Citra')]));
            mocks.save.mockResolvedValue({
                success: true,
                data: { ...SAVED, removed: 3, removedOtherPeriod: 2, moved: 1 },
            });
            await saveWith();
            fireEvent.click(
                within(await screen.findByRole('alertdialog')).getByRole('button', {
                    name: 'Tetap simpan',
                }),
            );

            await waitFor(() =>
                expect(mocks.toastSuccess).toHaveBeenCalledWith(
                    'Jadwal tersimpan. 2 jadwal periode lain dihapus, 1 dipersingkat.',
                ),
            );
        });

        it('names the kind of row when only shortened rows exist', async () => {
            mocks.save.mockResolvedValue({ success: true, data: { ...SAVED, moved: 2 } });
            await saveWith();

            await waitFor(() =>
                expect(mocks.toastSuccess).toHaveBeenCalledWith(
                    'Jadwal tersimpan. 2 jadwal periode lain dipersingkat.',
                ),
            );
        });

        it('shows the error and does not save when the preview fails', async () => {
            mocks.preview.mockResolvedValue({
                success: false,
                error: 'Shift nonaktif tidak bisa dipakai di jadwal: Sore',
            });
            await saveWith();

            await waitFor(() =>
                expect(mocks.toastError).toHaveBeenCalledWith(
                    'Shift nonaktif tidak bisa dipakai di jadwal: Sore',
                ),
            );
            expect(mocks.save).not.toHaveBeenCalled();
            // Toast muncul sebelum tombol kembali dari keadaan menyimpan.
            await waitFor(() => expect(saveButton().disabled).toBe(false));
        });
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
