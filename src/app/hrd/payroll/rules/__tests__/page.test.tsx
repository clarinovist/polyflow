// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWeeklyPayrollRules } from '@/actions/hrd/payroll-rules';
import { DEFAULT_WEEKLY_PAYROLL_POLICY } from '@/services/hrd/weekly-payroll-policy';
import WeeklyPayrollRulesPage from '../page';

vi.mock('@/actions/hrd/payroll-rules', () => ({
    getWeeklyPayrollRules: vi.fn(),
    saveWeeklyPayrollRules: vi.fn(),
    saveAttendanceBonusRecipients: vi.fn(),
}));
vi.mock('sonner', () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}));

function mockRules(overrides: Record<string, unknown> = {}) {
    vi.mocked(getWeeklyPayrollRules).mockResolvedValue({
        success: true,
        data: {
            policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
            invalidSections: [],
            lateGraceMinutes: 10,
            candidates: [
                {
                    employeeId: 'e-1',
                    code: 'EMP-1',
                    name: 'Ali',
                    payType: 'DAILY',
                    isRecipient: false,
                    amount: null,
                },
            ],
            canEdit: true,
            ...overrides,
        },
    } as never);
}

const saveRulesButton = () =>
    screen.getByRole('button', { name: 'Simpan aturan' }) as HTMLButtonElement;

afterEach(cleanup);

describe('WeeklyPayrollRulesPage', () => {
    beforeEach(() => vi.resetAllMocks());

    it('shows every selectable rule and the premi recipients', async () => {
        mockRules();

        render(await WeeklyPayrollRulesPage());

        for (const title of [
            'Minggu gajian',
            'Upah harian',
            'Lembur',
            'Premi hadir',
            'Potongan BPJS',
            'Pembulatan total',
            'Penerima premi hadir',
        ]) {
            expect(screen.getByText(title)).toBeTruthy();
        }
        expect(
            screen.getByRole('checkbox', { name: 'Penerima premi hadir: Ali' }),
        ).toBeTruthy();
        expect(saveRulesButton().disabled).toBe(true);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('names the stored sections that fell back to the default', async () => {
        mockRules({ invalidSections: ['bpjs', 'rounding'] });

        render(await WeeklyPayrollRulesPage());

        expect(screen.getByRole('alert').textContent).toContain(
            'Potongan BPJS, Pembulatan total',
        );
        // Pilihan yang tampil bisa langsung disimpan ulang untuk memperbaikinya.
        expect(saveRulesButton().disabled).toBe(false);
    });

    it('offers no save controls to a read-only user', async () => {
        mockRules({ canEdit: false });

        render(await WeeklyPayrollRulesPage());

        expect(screen.queryByRole('button', { name: 'Simpan aturan' })).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'Simpan penerima' }),
        ).toBeNull();
    });

    it('renders an error when the rules cannot be loaded', async () => {
        vi.mocked(getWeeklyPayrollRules).mockResolvedValue({
            success: false,
            error: 'x',
        } as never);

        render(await WeeklyPayrollRulesPage());

        expect(screen.getByRole('alert').textContent).toContain(
            'Gagal memuat aturan gaji mingguan',
        );
        expect(screen.queryByRole('button', { name: 'Simpan aturan' })).toBeNull();
    });
});
