// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import HrdShiftsPage from '../page';

const mocks = vi.hoisted(() => ({
    shifts: vi.fn(),
    roster: vi.fn(),
    refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/actions/admin/work-shifts', () => ({ getWorkShifts: mocks.shifts }));
vi.mock('@/actions/hrd/shift-roster', () => ({ getShiftRoster: mocks.roster }));
vi.mock('@/components/production/ShiftList', () => ({
    ShiftList: ({ shifts }: { shifts: { name: string }[] }) => (
        <ul>{shifts.map((s) => <li key={s.name}>{s.name}</li>)}</ul>
    ),
}));
vi.mock('@/components/production/ShiftPageHeader', () => ({ ShiftPageHeader: () => null }));
vi.mock('@/components/hrd/shifts/ShiftRosterPlanner', () => ({
    ShiftRosterPlanner: (props: {
        initialFrom: string;
        initialTo: string;
        canEdit: boolean;
        initialRoster: { employees: { name: string }[] };
    }) => (
        <div data-testid="planner">
            {props.initialFrom}|{props.initialTo}|{String(props.canEdit)}|
            {props.initialRoster.employees.map((e) => e.name).join(',')}
        </div>
    ),
}));

const ROSTER_DATA = {
    shifts: [],
    employees: [{ name: 'Ali' }],
    canEdit: true,
};

beforeEach(() => {
    vi.resetAllMocks();
    mocks.roster.mockResolvedValue({ success: true, data: ROSTER_DATA });
});
afterEach(cleanup);

describe('HRD Jam Shift page', () => {
    it('lists the shared work shifts and explains the schedule per period', async () => {
        mocks.shifts.mockResolvedValue({ success: true, data: [{ name: 'Kantor' }, { name: 'Shift Pagi' }] });

        render(await HrdShiftsPage());

        expect(screen.getByRole('heading', { name: 'Jam Shift' })).toBeTruthy();
        expect(screen.getByText('Kantor')).toBeTruthy();
        expect(screen.getByText(/profil karyawan, tab Shift/)).toBeTruthy();
        expect(screen.getByText(/Jadwal shift per periode \(daftar karyawan per shift\)/)).toBeTruthy();
    });

    it('shows the period planner with a one-week default period and the loaded roster', async () => {
        mocks.shifts.mockResolvedValue({ success: true, data: [{ name: 'Kantor' }] });

        render(await HrdShiftsPage());

        const [from, to, canEdit, names] = screen.getByTestId('planner').textContent!.split('|');
        expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
        expect(days).toBe(6);
        expect(canEdit).toBe('true');
        expect(names).toBe('Ali');
        expect(mocks.roster).toHaveBeenCalledWith(from, to);
    });

    it('keeps the shift list when only the period roster fails to load', async () => {
        mocks.shifts.mockResolvedValue({ success: true, data: [{ name: 'Kantor' }] });
        mocks.roster.mockResolvedValue({ success: false, error: 'private detail' });

        render(await HrdShiftsPage());

        expect(screen.getByText('Kantor')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toContain('Jadwal shift per periode gagal dimuat');
        expect(screen.queryByText('private detail')).toBeNull();
        expect(screen.queryByTestId('planner')).toBeNull();
    });

    it('shows a read error instead of an empty list when loading fails', async () => {
        mocks.shifts.mockResolvedValue({ success: false, error: 'private detail' });

        render(await HrdShiftsPage());

        expect(screen.getByRole('alert')).toBeTruthy();
        expect(screen.queryByText('private detail')).toBeNull();
        expect(mocks.roster).not.toHaveBeenCalled();
    });
});
