// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';

const mocks = vi.hoisted(() => ({
    save: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/hrd/payroll-rules', () => ({
    saveWeeklyPayrollRules: (...a: unknown[]) => mocks.save(...a),
}));
vi.mock('sonner', () => ({
    toast: {
        success: (...a: unknown[]) => mocks.toastSuccess(...a),
        error: (...a: unknown[]) => mocks.toastError(...a),
    },
}));

import { WeeklyPayrollRulesForm } from '../WeeklyPayrollRulesForm';

const base = DEFAULT_WEEKLY_PAYROLL_POLICY;

function renderForm(
    policy: WeeklyPayrollPolicy = base,
    canEdit = true,
    needsResave = false,
) {
    render(
        <WeeklyPayrollRulesForm
            initialPolicy={policy}
            canEdit={canEdit}
            lateGraceMinutes={10}
            needsResave={needsResave}
        />,
    );
}

const radio = (name: string) =>
    screen.getByRole('radio', { name }) as HTMLButtonElement;
const saveButton = () =>
    screen.getByRole('button', { name: 'Simpan aturan' }) as HTMLButtonElement;
const summaryLines = () =>
    Array.from(
        screen.getByRole('list', { name: 'Ringkasan pilihan' }).children,
    ).map((li) => li.textContent);

/** RupiahInput meneruskan nilai saat kolom ditinggalkan. */
function typeRupiah(label: string, text: string) {
    const input = screen.getByLabelText(label);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
}

describe('WeeklyPayrollRulesForm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.save.mockImplementation(async (policy: WeeklyPayrollPolicy) => ({
            success: true,
            data: { policy },
        }));
        vi.spyOn(window, 'confirm').mockReturnValue(true);
    });

    afterEach(cleanup);

    it('shows the current choices and has nothing to save yet', () => {
        renderForm();

        expect(radio('Sesuai jam kerja').getAttribute('aria-checked')).toBe(
            'true',
        );
        expect(
            radio('Otomatis dari jam absensi').getAttribute('aria-checked'),
        ).toBe('true');
        expect(radio('Sebulan sekali').getAttribute('aria-checked')).toBe(
            'true',
        );
        expect(radio('Tidak dibulatkan').getAttribute('aria-checked')).toBe(
            'true',
        );
        expect(saveButton().disabled).toBe(true);
        expect(summaryLines()).toHaveLength(7);
        expect(
            radio('Hanya bila ada absensi hadir').getAttribute('aria-checked'),
        ).toBe('true');
        expect(summaryLines()[0]).toBe('Minggu gajian Senin–Minggu');
    });

    it('lets HR re-save unchanged choices when stored rules were unreadable', async () => {
        renderForm(base, true, true);

        expect(saveButton().disabled).toBe(false);
        expect(screen.getByRole('status').textContent).toBe(
            'Simpan untuk memperbaiki aturan yang tidak terbaca',
        );

        fireEvent.click(saveButton());

        await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(base));
        await waitFor(() => expect(saveButton().disabled).toBe(true));
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('keeps the repair save available when saving it fails', async () => {
        mocks.save.mockResolvedValue({ success: false, error: 'Gagal' });
        renderForm(base, true, true);

        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith('Gagal'),
        );
        expect(saveButton().disabled).toBe(false);
    });

    it('warns that a zero standard amount only pays personal amounts', () => {
        renderForm({
            ...base,
            attendanceBonus: { ...base.attendanceBonus, enabled: true },
        });

        expect(screen.getByText(/Nominal standar masih Rp 0/)).toBeTruthy();

        typeRupiah('Nominal standar per minggu (Rp)', '50000');

        expect(screen.queryByText(/Nominal standar masih Rp 0/)).toBeNull();
    });

    it('saves a changed choice and settles on the saved rules', async () => {
        renderForm();

        fireEvent.click(radio('Selalu penuh selama hadir'));
        expect(saveButton().disabled).toBe(false);
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                dailyWage: { mode: 'FULL_DAY', toleranceMinutes: 15 },
            }),
        );
        await waitFor(() =>
            expect(mocks.toastSuccess).toHaveBeenCalledWith(
                'Aturan gaji mingguan disimpan',
            ),
        );
        await waitFor(() => expect(saveButton().disabled).toBe(true));
        expect(window.confirm).not.toHaveBeenCalled();
    });

    it('asks for the tolerance only when that choice is picked and refuses an empty value', async () => {
        renderForm();
        expect(
            screen.queryByLabelText('Toleransi kekurangan jam (menit)'),
        ).toBeNull();

        fireEvent.click(
            radio('Penuh bila kekurangan jam masih dalam toleransi'),
        );
        const tolerance = screen.getByLabelText(
            'Toleransi kekurangan jam (menit)',
        ) as HTMLInputElement;
        expect(tolerance.value).toBe('15');

        fireEvent.change(tolerance, { target: { value: '' } });
        fireEvent.click(saveButton());
        expect(mocks.toastError).toHaveBeenCalledWith(
            'Isi toleransi upah harian dengan angka 1–240 menit',
        );
        expect(mocks.save).not.toHaveBeenCalled();

        fireEvent.change(tolerance, { target: { value: '20' } });
        fireEvent.click(saveButton());
        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 20 },
            }),
        );
    });

    it('asks which overtime hours are paid only for the approved-overtime source', () => {
        renderForm();
        const basisLabel = 'Sesuai jam yang disetujui';
        expect(screen.queryByRole('radio', { name: basisLabel })).toBeNull();

        fireEvent.click(radio('Hanya lembur yang disetujui'));
        expect(radio(basisLabel).getAttribute('aria-checked')).toBe('false');
        expect(
            radio('Paling banyak sebesar jam lebih di absensi').getAttribute(
                'aria-checked',
            ),
        ).toBe('true');

        fireEvent.click(radio('Tidak dihitung'));
        expect(screen.queryByRole('radio', { name: basisLabel })).toBeNull();
    });

    it('saves the approved-hours basis chosen under the approved-overtime source', async () => {
        renderForm();

        fireEvent.click(radio('Hanya lembur yang disetujui'));
        fireEvent.click(radio('Sesuai jam yang disetujui'));
        expect(summaryLines()[2]).toBe(
            'Lembur dibayar sesuai jam yang disetujui HRD',
        );
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                overtime: {
                    ...base.overtime,
                    source: 'MANUAL',
                    manualBasis: 'APPROVED_HOURS',
                },
            }),
        );
    });

    it('saves the overtime tolerance and the early-arrival choice, after confirming', async () => {
        renderForm();

        fireEvent.change(
            screen.getByLabelText('Lembur sampai sekian menit tidak dihitung'),
            { target: { value: '10' } },
        );
        fireEvent.click(
            screen.getByRole('switch', { name: 'Datang lebih awal dihitung lembur' }),
        );
        expect(summaryLines()[2]).toBe(
            'Lembur dihitung otomatis dari jam absensi; lembur sampai 10 menit tidak dihitung; datang lebih awal tidak dihitung lembur',
        );
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                overtime: {
                    ...base.overtime,
                    toleranceMinutes: 10,
                    earlyArrivalCountsAsOvertime: false,
                },
            }),
        );
        const [question] = vi.mocked(window.confirm).mock.calls[0];
        expect(question).toContain('Aturan hitung lembur berubah');
    });

    it('shows the overtime tolerance whatever the overtime source is', () => {
        renderForm({
            ...base,
            overtime: { ...base.overtime, source: 'NONE' },
        });

        expect(
            screen.getByLabelText('Lembur sampai sekian menit tidak dihitung'),
        ).toBeTruthy();
        expect(
            screen
                .getByRole('switch', { name: 'Datang lebih awal dihitung lembur' })
                .getAttribute('aria-checked'),
        ).toBe('true');
    });

    it('refuses an overtime tolerance above 120 minutes without saving', () => {
        renderForm();

        fireEvent.change(
            screen.getByLabelText('Lembur sampai sekian menit tidak dihitung'),
            { target: { value: '121' } },
        );
        fireEvent.click(saveButton());

        expect(mocks.toastError).toHaveBeenCalledWith(
            'Isi batas lembur yang tidak dihitung dengan angka 0–120 menit',
        );
        expect(mocks.save).not.toHaveBeenCalled();
    });

    it('reveals the premi hadir settings when switched on and saves them', async () => {
        renderForm();
        expect(
            screen.queryByLabelText('Nominal standar per minggu (Rp)'),
        ).toBeNull();

        fireEvent.click(
            screen.getByRole('switch', { name: 'Aktifkan premi hadir' }),
        );
        typeRupiah('Nominal standar per minggu (Rp)', '50000');
        fireEvent.change(
            screen.getByLabelText('Minimal hari hadir dalam seminggu'),
            { target: { value: '5' } },
        );
        fireEvent.click(radio('Sakit dan cuti dihitung hadir'));
        fireEvent.click(
            screen.getByRole('switch', { name: 'Telat menghanguskan premi' }),
        );
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                attendanceBonus: {
                    enabled: true,
                    defaultAmount: 50000,
                    minDaysPresent: 5,
                    leaveRule: 'PAID_LEAVE_COUNTS',
                    lateForfeits: true,
                },
            }),
        );
    });

    it('tells which lateness tolerance the premi rule uses', () => {
        renderForm({
            ...base,
            attendanceBonus: { ...base.attendanceBonus, enabled: true },
        });

        expect(screen.getByText(/jam mulai shift lebih dari 10 menit/)).toBeTruthy();
    });

    it('updates the summary while choices change', () => {
        renderForm();

        fireEvent.change(
            screen.getByLabelText('Minggu gajian dimulai hari'),
            { target: { value: '6' } },
        );
        fireEvent.click(radio('Dicicil empat kali'));
        fireEvent.click(radio('Kelipatan Rp 1.000'));
        fireEvent.click(radio('Selalu ke atas'));

        expect(summaryLines()[0]).toBe('Minggu gajian Sabtu–Jumat');
        expect(summaryLines()[5]).toBe(
            'BPJS dipotong seperempat tiap minggu, empat kali sebulan',
        );
        expect(screen.getByText('Satu minggu gajian: Sabtu–Jumat.')).toBeTruthy();
    });

    it('saves the week start, BPJS timing and rounding together', async () => {
        renderForm();

        fireEvent.change(
            screen.getByLabelText('Minggu gajian dimulai hari'),
            { target: { value: '6' } },
        );
        fireEvent.click(radio('Tidak dihitung'));
        fireEvent.click(radio('Dicicil empat kali'));
        fireEvent.click(radio('Kelipatan Rp 1.000'));
        fireEvent.click(radio('Selalu ke atas'));
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                weekStartDay: 6,
                overtime: { ...base.overtime, source: 'NONE' },
                bpjs: { timing: 'EVERY_WEEK' },
                rounding: { unit: 1000, direction: 'UP' },
            }),
        );
        // Batas minggu dan jadwal potong BPJS menghitung ulang minggu lama: wajib dikonfirmasi.
        expect(window.confirm).toHaveBeenCalledTimes(1);
        const [question] = vi.mocked(window.confirm).mock.calls[0];
        expect(question).toContain('dari Senin–Minggu menjadi Sabtu–Jumat');
        expect(question).toContain('Waktu potong BPJS berubah');
        expect(question).toContain('Lanjutkan menyimpan?');
    });

    it('saves the piece work rule that pays without looking at attendance, after confirming', async () => {
        renderForm();

        fireEvent.click(
            radio('Sesuai hasil produksi, tanpa melihat absensi'),
        );
        expect(summaryLines()[3]).toBe(
            'Borongan dibayar sesuai hasil produksi, tanpa melihat absensi',
        );
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                pieceWork: { requireAttendance: false },
            }),
        );
        expect(window.confirm).toHaveBeenCalledTimes(1);
        const [question] = vi.mocked(window.confirm).mock.calls[0];
        expect(question).toContain('Aturan upah borongan berubah');
        await waitFor(() => expect(saveButton().disabled).toBe(true));
    });

    it('shows the saved piece work choice and lets HR go back to requiring attendance', async () => {
        renderForm({ ...base, pieceWork: { requireAttendance: false } });

        expect(
            radio('Sesuai hasil produksi, tanpa melihat absensi').getAttribute(
                'aria-checked',
            ),
        ).toBe('true');

        fireEvent.click(radio('Hanya bila ada absensi hadir'));
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.save).toHaveBeenCalledWith({
                ...base,
                pieceWork: { requireAttendance: true },
            }),
        );
    });

    it('saves nothing and keeps the choices when the pay week change is not confirmed', () => {
        vi.mocked(window.confirm).mockReturnValue(false);
        renderForm();

        fireEvent.change(
            screen.getByLabelText('Minggu gajian dimulai hari'),
            { target: { value: '6' } },
        );
        fireEvent.click(saveButton());

        expect(window.confirm).toHaveBeenCalledTimes(1);
        expect(mocks.save).not.toHaveBeenCalled();
        expect(summaryLines()[0]).toBe('Minggu gajian Sabtu–Jumat');
        expect(saveButton().disabled).toBe(false);
    });

    it('hides the rounding direction while the total is not rounded', () => {
        renderForm();

        expect(screen.queryByRole('radio', { name: 'Selalu ke atas' })).toBeNull();
    });

    it('discards unsaved changes on request', () => {
        renderForm();

        fireEvent.click(radio('Selalu penuh selama hadir'));
        expect(screen.getByRole('status').textContent).toBe(
            'Ada perubahan yang belum disimpan',
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'Batalkan perubahan' }),
        );

        expect(radio('Sesuai jam kerja').getAttribute('aria-checked')).toBe(
            'true',
        );
        expect(saveButton().disabled).toBe(true);
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('reports the server message and keeps the changes when saving fails', async () => {
        mocks.save.mockResolvedValue({
            success: false,
            error: 'Aturan gaji mingguan tidak valid',
        });
        renderForm();

        fireEvent.click(radio('Selalu penuh selama hadir'));
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith(
                'Aturan gaji mingguan tidak valid',
            ),
        );
        expect(
            radio('Selalu penuh selama hadir').getAttribute('aria-checked'),
        ).toBe('true');
        await waitFor(() => expect(saveButton().disabled).toBe(false));
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('is read-only for a user who may not change the rules', () => {
        renderForm(base, false);

        expect(screen.queryByRole('button', { name: 'Simpan aturan' })).toBeNull();
        expect(radio('Selalu penuh selama hadir').disabled).toBe(true);
        expect(
            (
                screen.getByLabelText(
                    'Minggu gajian dimulai hari',
                ) as HTMLSelectElement
            ).disabled,
        ).toBe(true);
        expect(
            screen.getByText(/Anda hanya dapat melihat aturan/),
        ).toBeTruthy();

        fireEvent.click(radio('Selalu penuh selama hadir'));
        expect(radio('Sesuai jam kerja').getAttribute('aria-checked')).toBe(
            'true',
        );
    });
});
