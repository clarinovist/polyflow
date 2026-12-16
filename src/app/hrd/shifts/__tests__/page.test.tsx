// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import HrdShiftsPage from '../page';

const mocks = vi.hoisted(() => ({ shifts: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/actions/admin/work-shifts', () => ({ getWorkShifts: mocks.shifts }));
vi.mock('@/components/production/ShiftList', () => ({
    ShiftList: ({ shifts }: { shifts: { name: string }[] }) => (
        <ul>{shifts.map((s) => <li key={s.name}>{s.name}</li>)}</ul>
    ),
}));
vi.mock('@/components/production/ShiftPageHeader', () => ({ ShiftPageHeader: () => null }));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('HRD Jam Shift page', () => {
    it('lists the shared work shifts and explains per-employee assignment', async () => {
        mocks.shifts.mockResolvedValue({ success: true, data: [{ name: 'Kantor' }, { name: 'Shift Pagi' }] });

        render(await HrdShiftsPage());

        expect(screen.getByRole('heading', { name: 'Jam Shift' })).toBeTruthy();
        expect(screen.getByText('Kantor')).toBeTruthy();
        expect(screen.getByText(/profil karyawan, tab Shift/)).toBeTruthy();
    });

    it('shows a read error instead of an empty list when loading fails', async () => {
        mocks.shifts.mockResolvedValue({ success: false, error: 'private detail' });

        render(await HrdShiftsPage());

        expect(screen.getByRole('alert')).toBeTruthy();
        expect(screen.queryByText('private detail')).toBeNull();
    });
});
