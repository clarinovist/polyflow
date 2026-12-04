// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ getAllWeeklyPayroll: vi.fn() }));

vi.mock('@/actions/hrd/payroll', () => ({
    getAllWeeklyPayroll: mocks.getAllWeeklyPayroll,
}));

vi.mock('@/components/common/url-week-picker', () => ({
    UrlWeekPicker: () => null,
}));

import PayrollPage from '../page';

afterEach(cleanup);

describe('PayrollPage date param and load error', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllWeeklyPayroll.mockResolvedValue({ success: true, data: [] });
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

    it('renders an error instead of an empty table when loading fails', async () => {
        mocks.getAllWeeklyPayroll.mockResolvedValue({ success: false, error: 'x' });

        render(await PayrollPage({ searchParams: Promise.resolve({}) }));

        expect(screen.getByRole('alert').textContent).toContain(
            'Gagal memuat gaji mingguan',
        );
    });
});
