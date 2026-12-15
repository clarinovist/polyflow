// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DEFAULT_WEEKLY_PAYROLL_POLICY } from '@/services/hrd/weekly-payroll-policy';

const mocks = vi.hoisted(() => ({ getAllWeeklyPayroll: vi.fn() }));

vi.mock('@/actions/hrd/weekly-loan-deductions', () => ({
    getWeeklyLoanDeductionAccess: vi.fn(),
    recordWeeklyLoanDeductions: vi.fn(),
}));
vi.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/actions/hrd/payroll', () => ({
    getAllWeeklyPayroll: mocks.getAllWeeklyPayroll,
}));

vi.mock('@/components/common/url-week-picker', () => ({
    UrlWeekPicker: () => null,
}));

import PayrollPage from '../page';

const EMPTY_WEEK = {
    weekStart: new Date('2026-11-30T00:00:00.000Z'),
    weekEnd: new Date('2026-12-06T23:59:59.999Z'),
    policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
    rows: [],
};

afterEach(cleanup);

describe('PayrollPage date param and load error', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllWeeklyPayroll.mockResolvedValue({
            success: true,
            data: EMPTY_WEEK,
        });
    });

    it('falls back to the current week for an invalid ?date instead of crashing', async () => {
        await expect(
            PayrollPage({ searchParams: Promise.resolve({ date: 'garbage' }) }),
        ).resolves.toBeTruthy();

        expect(mocks.getAllWeeklyPayroll).toHaveBeenCalledWith(undefined);
    });

    it('passes a valid ?date through', async () => {
        await PayrollPage({ searchParams: Promise.resolve({ date: '2026-11-30' }) });

        expect(mocks.getAllWeeklyPayroll).toHaveBeenCalledWith('2026-11-30');
    });

    it('shows an empty week without export or print actions', async () => {
        render(await PayrollPage({ searchParams: Promise.resolve({}) }));

        expect(screen.getByText('Tidak ada data')).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Cetak slip/ })).toBeNull();
        expect(screen.queryByRole('link', { name: /Unduh CSV/ })).toBeNull();
    });

    it('renders an error instead of an empty table when loading fails', async () => {
        mocks.getAllWeeklyPayroll.mockResolvedValue({ success: false, error: 'x' });

        render(await PayrollPage({ searchParams: Promise.resolve({}) }));

        expect(screen.getByRole('alert').textContent).toContain(
            'Gagal memuat gaji mingguan',
        );
        // Tanpa aturan yang terbaca, layar tidak menebak aturan tenant.
        expect(screen.queryByText('Aturan hitung yang dipakai')).toBeNull();
        expect(screen.queryByText(/BPJS dipotong/)).toBeNull();
    });
});
