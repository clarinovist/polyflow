// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/actions/hrd/attendance-overview', () => ({
    getHrdAttendanceOverview: vi.fn(),
}));
vi.mock('next/link', () => ({
    default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...rest}>{children}</a>
    ),
}));
vi.mock('../AttendanceHeadcountChart', () => ({
    AttendanceHeadcountChart: ({ days }: { days: unknown[] }) => <div data-testid="chart">{days.length} hari</div>,
}));

import { getHrdAttendanceOverview } from '@/actions/hrd/attendance-overview';
import { HrdAttendanceOverview } from '../HrdAttendanceOverview';
import { formatRate, formatShortDate, rateToneClass } from '../attendance-overview-format';

const mocked = vi.mocked(getHrdAttendanceOverview);
const TABLE_NAME = 'Persentase masuk per karyawan';
const MOBILE_LIST_NAME = 'Persentase masuk per karyawan (ringkas)';
const EMPTY_TEXT = 'Tidak ada karyawan yang cocok.';

async function findMobileList() {
    return screen.findByRole('list', { name: MOBILE_LIST_NAME });
}

function employee(i: number, rate: number | null) {
    return {
        employeeId: `e${i}`,
        name: `Karyawan ${String(i).padStart(2, '0')}`,
        code: `K-${i}`,
        workingDays: 10,
        present: rate === null ? 0 : rate / 10,
        late: 1,
        onLeave: 0,
        absent: 0,
        noRecord: 0,
        rate,
    };
}

const overview = {
    from: '2026-11-04',
    to: '2026-12-03',
    days: [{ date: '2026-12-03', present: 8, eligibleHeadcount: 10, attendanceRate: 80 }],
    averageRate: 85.5,
    employees: Array.from({ length: 12 }, (_, i) => employee(i + 1, 50 + i)),
};

describe('HrdAttendanceOverview', () => {
    beforeEach(() => {
        mocked.mockReset();
    });

    it('loads 30 days by default and shows chart, average and the lowest ten employees', async () => {
        mocked.mockResolvedValue({ success: true, data: overview });
        render(<HrdAttendanceOverview />);

        expect(await screen.findByTestId('chart')).toBeDefined();
        expect(mocked).toHaveBeenCalledWith({ days: 30 });
        expect(screen.getByText('85,5%')).toBeDefined();
        expect(screen.getByText(/s\.d\. kemarin/)).toBeDefined();
        const table = screen.getByRole('table', { name: 'Persentase masuk per karyawan' });
        expect(within(table).getAllByRole('row')).toHaveLength(11);
        fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua (12 karyawan)' }));
        expect(within(table).getAllByRole('row')).toHaveLength(13);
    });

    it('collapses the mobile list to ten employees until "Tampilkan semua" is pressed', async () => {
        mocked.mockResolvedValue({ success: true, data: overview });
        render(<HrdAttendanceOverview />);

        const list = await findMobileList();
        expect(within(list).getAllByRole('listitem')).toHaveLength(10);
        fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua (12 karyawan)' }));
        expect(within(list).getAllByRole('listitem')).toHaveLength(12);
    });

    it('shows only the non-zero attendance chips in the mobile list', async () => {
        const withCounts = { ...employee(1, 40), late: 1, onLeave: 1, absent: 2, noRecord: 0 };
        mocked.mockResolvedValue({ success: true, data: { ...overview, employees: [withCounts] } });
        render(<HrdAttendanceOverview />);

        const list = await findMobileList();
        expect(within(list).getByText('Terlambat 1')).toBeDefined();
        expect(within(list).getByText('Izin 1')).toBeDefined();
        expect(within(list).getByText('Alpa 2')).toBeDefined();
        expect(within(list).queryByText(/Tanpa catatan/)).toBeNull();
        expect(within(list).queryByText(/(Terlambat|Izin|Alpa) 0/)).toBeNull();
    });

    it('filters employees by name or code in both layouts', async () => {
        mocked.mockResolvedValue({ success: true, data: overview });
        render(<HrdAttendanceOverview />);
        await screen.findByTestId('chart');

        fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'k-12' } });
        expect(screen.getAllByText('Karyawan 12')).toHaveLength(2);
        expect(screen.queryByText('Karyawan 01')).toBeNull();
        fireEvent.change(screen.getByLabelText('Cari karyawan'), { target: { value: 'zzz' } });
        expect(screen.getByText(EMPTY_TEXT, { selector: 'p' })).toBeDefined();
        expect(within(screen.getByRole('table', { name: TABLE_NAME })).getByText(EMPTY_TEXT)).toBeDefined();
    });

    it('reloads when another range is chosen', async () => {
        mocked.mockResolvedValue({ success: true, data: overview });
        render(<HrdAttendanceOverview />);
        await screen.findByTestId('chart');

        fireEvent.click(screen.getByRole('button', { name: '7 hari' }));
        await waitFor(() => expect(mocked).toHaveBeenLastCalledWith({ days: 7 }));
        expect(screen.getByRole('button', { name: '7 hari' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('shows an honest error with retry', async () => {
        mocked.mockResolvedValueOnce({ success: false, error: 'Akses ditolak' } as never);
        render(<HrdAttendanceOverview />);

        expect((await screen.findByRole('alert')).textContent).toContain('Akses ditolak');
        mocked.mockRejectedValueOnce(new Error('network'));
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Gagal memuat ringkasan kehadiran'),
        );
    });

    it('says so when there are no active employees', async () => {
        mocked.mockResolvedValue({ success: true, data: { ...overview, employees: [] } });
        render(<HrdAttendanceOverview />);

        expect(await screen.findByText('Belum ada karyawan aktif.')).toBeDefined();
    });
});

describe('attendance overview format', () => {
    it('formats rates, dates and tones', () => {
        expect(formatRate(null)).toBe('—');
        expect(formatRate(66.67)).toBe('66,7%');
        expect(formatShortDate('2026-11-09')).toMatch(/^9 Nov/);
        expect(rateToneClass(null)).toBe('bg-muted');
        expect(rateToneClass(95)).toBe('bg-emerald-500');
        expect(rateToneClass(80)).toBe('bg-amber-500');
        expect(rateToneClass(40)).toBe('bg-rose-500');
    });
});
