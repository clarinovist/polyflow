// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FactoryMonitorTrends as TrendsData } from '@/services/production/factory-monitor/types';

vi.mock('@/actions/production/factory-monitor', () => ({
    getFactoryMonitorTrends: vi.fn(),
}));
vi.mock('@/components/production/factory-monitor/MonitorBarChart', () => ({
    MonitorBarChart: ({ points }: { points: unknown[] }) => (
        <div data-testid="bar-chart">{points.length} titik</div>
    ),
}));
vi.mock('@/components/production/factory-monitor/MonitorLineChart', () => ({
    MonitorLineChart: ({ points }: { points: unknown[] }) => (
        <div data-testid="line-chart">{points.length} titik</div>
    ),
}));
vi.mock('@/components/production/factory-monitor/OnTimeWeeklyChart', () => ({
    OnTimeWeeklyChart: ({ points }: { points: unknown[] }) => (
        <div data-testid="weekly-chart">{points.length} minggu</div>
    ),
}));

import { getFactoryMonitorTrends } from '@/actions/production/factory-monitor';
import { FactoryMonitorTrends } from '../FactoryMonitorTrends';

const mocked = vi.mocked(getFactoryMonitorTrends);

const trends: TrendsData = {
    generatedAt: '2026-12-05T00:00:00.000Z',
    from: '2026-11-05',
    to: '2026-12-04',
    output: {
        status: 'AVAILABLE',
        data: [
            {
                process: 'MIXING',
                unit: 'KG',
                total: 1500,
                points: [
                    { date: '2026-12-03', quantity: 1000 },
                    { date: '2026-12-04', quantity: 500 },
                ],
            },
            {
                process: 'MIXING',
                unit: 'PCS',
                total: 40,
                points: [{ date: '2026-12-04', quantity: 40 }],
            },
        ],
    },
    downtime: {
        status: 'AVAILABLE',
        data: {
            totalMinutes: 125,
            incidents: 3,
            daily: [
                { date: '2026-12-03', minutes: 65 },
                { date: '2026-12-04', minutes: 60 },
            ],
            topMachines: [
                { label: 'M-01 Extruder', minutes: 80, incidents: 2 },
                { label: 'M-02 Mixer', minutes: 40, incidents: 1 },
            ],
            topReasons: [{ label: 'Kabel putus', minutes: 125, incidents: 3 }],
        },
    },
    queues: {
        status: 'AVAILABLE',
        data: [
            {
                key: 'MATERIAL_ORDER',
                label: 'Permintaan Bahan',
                total: 2,
                buckets: { UP_TO_1: 1, DAYS_2_3: 0, DAYS_4_7: 0, OVER_7: 1 },
                oldestDays: 9,
            },
            {
                key: 'PURCHASE_REQUEST',
                label: 'Purchase Request',
                total: 0,
                buckets: { UP_TO_1: 0, DAYS_2_3: 0, DAYS_4_7: 0, OVER_7: 0 },
                oldestDays: null,
            },
            {
                key: 'PURCHASE_ORDER',
                label: 'Purchase Order',
                total: 2,
                buckets: { UP_TO_1: 2, DAYS_2_3: 0, DAYS_4_7: 0, OVER_7: 0 },
                oldestDays: 1,
            },
        ],
    },
    affal: {
        status: 'AVAILABLE',
        data: {
            warningPercent: 10,
            anomalyPercent: 15,
            processes: [
                {
                    process: 'EXTRUSION',
                    produced: 900,
                    affal: 100,
                    rate: 10,
                    level: 'WARNING',
                    daily: [{ date: '2026-12-04', rate: 10 }],
                },
                {
                    process: 'MIXING',
                    produced: 980,
                    affal: 20,
                    rate: 2,
                    level: 'OK',
                    daily: [{ date: '2026-12-04', rate: 2 }],
                },
                {
                    process: 'PACKING',
                    produced: 50,
                    affal: 20,
                    rate: 28.6,
                    level: 'ANOMALY',
                    daily: [{ date: '2026-12-04', rate: null }],
                },
                {
                    process: 'OTHER',
                    produced: 0,
                    affal: 0,
                    rate: null,
                    level: 'NONE',
                    daily: [{ date: '2026-12-04', rate: null }],
                },
            ],
        },
    },
    realization: {
        status: 'AVAILABLE',
        data: [
            {
                process: 'EXTRUSION',
                unit: 'KG',
                orders: 4,
                planned: 1000,
                actual: 1050,
                rate: 105,
                atOrAbove100: 2,
                between90And100: 1,
                below90: 1,
            },
        ],
    },
    onTime: {
        status: 'AVAILABLE',
        data: {
            completed: 6,
            measured: 4,
            onTime: 3,
            late: 1,
            withoutPlan: 2,
            rate: 75,
            weekly: [{ weekStart: '2026-11-30', onTime: 3, late: 1 }],
        },
    },
    outputPerPresent: {
        status: 'AVAILABLE',
        data: [
            {
                process: 'PACKING',
                unit: 'KG',
                average: 12.5,
                points: [
                    { date: '2026-12-03', present: 8, perPerson: 12.5 },
                    { date: '2026-12-04', present: 0, perPerson: null },
                ],
            },
        ],
    },
};

function renderTrends(data: TrendsData = trends) {
    mocked.mockResolvedValue({ success: true, data });
    render(<FactoryMonitorTrends />);
    return screen.findByText('5 Nov – 4 Des (s.d. kemarin)');
}

beforeEach(() => {
    mocked.mockReset();
});

describe('FactoryMonitorTrends range and load states', () => {
    it('loads 30 days by default with the reporting window subtitle', async () => {
        await renderTrends();

        expect(mocked).toHaveBeenCalledWith({ days: 30 });
        expect(screen.getByText('5 Nov – 4 Des (s.d. kemarin)')).toBeDefined();
        expect(
            screen.getByRole('button', { name: '30 hari' }).getAttribute('aria-pressed'),
        ).toBe('true');
    });

    it('reloads with 7 days when that range is chosen', async () => {
        await renderTrends();

        fireEvent.click(screen.getByRole('button', { name: '7 hari' }));

        await waitFor(() => expect(mocked).toHaveBeenLastCalledWith({ days: 7 }));
        expect(
            screen.getByRole('button', { name: '7 hari' }).getAttribute('aria-pressed'),
        ).toBe('true');
    });

    it('shows an honest error, then retries until the data arrives', async () => {
        mocked.mockResolvedValueOnce({
            success: false,
            error: 'Akses ditolak',
            code: 'AUTHORIZATION_ERROR',
        });
        render(<FactoryMonitorTrends />);

        expect((await screen.findByRole('alert')).textContent).toContain('Akses ditolak');

        mocked.mockRejectedValueOnce(new Error('network'));
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Gagal memuat tren pabrik'),
        );

        mocked.mockResolvedValueOnce({ success: true, data: trends });
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        expect(await screen.findByText('Mixing · KG')).toBeDefined();
    });
});

describe('FactoryMonitorTrends blocks', () => {
    it('keeps units apart: one title per process and unit, no merged total', async () => {
        await renderTrends();

        expect(screen.getByText('Mixing · PCS')).toBeDefined();
        expect(screen.getByText('1.500 KG')).toBeDefined();
        expect(screen.getByText('Satuan berbeda tidak dijumlahkan.')).toBeDefined();
    });

    it('shows an amber note for an unavailable block while the others render', async () => {
        mocked.mockResolvedValue({
            success: true,
            data: { ...trends, downtime: { status: 'UNAVAILABLE', data: null } },
        });
        render(<FactoryMonitorTrends />);

        const note = await screen.findByText(
            'Downtime mesin tidak tersedia. Nilai tidak diganti dengan nol.',
        );
        expect(note.getAttribute('role')).toBe('status');
        expect(screen.queryByText('Total durasi')).toBeNull();
        expect(screen.getByText('Mixing · KG')).toBeDefined();
    });

    it('shows downtime totals and ranked machines and reasons', async () => {
        await renderTrends();

        expect(screen.getByText('2 jam 5 menit')).toBeDefined();
        expect(screen.getByText('Mesin teratas')).toBeDefined();
        expect(screen.getByText('1 jam 20 menit · 2 insiden')).toBeDefined();
        expect(screen.getByText('Kabel putus')).toBeDefined();
    });

    it('shows queue buckets with counts, the oldest age, and an empty queue', async () => {
        await renderTrends();

        expect(screen.getByText('≤1 hari: 1')).toBeDefined();
        expect(screen.getByText('>7 hari: 1')).toBeDefined();
        expect(screen.getByText('terlama 9 hari')).toBeDefined();
        expect(screen.getByText('Tidak ada yang menunggu')).toBeDefined();
    });

    it('shows the affal badge for each level without mixed-unit totals', async () => {
        await renderTrends();

        expect(screen.getByText('Peringatan')).toBeDefined();
        expect(screen.getByText('Normal')).toBeDefined();
        expect(screen.getByText('Anomali')).toBeDefined();
        expect(screen.queryByText(/affal 100 dari/)).toBeNull();
        expect(
            screen.getByText(/% affal = affal ÷ \(output \+ affal\), sama dengan Analitik Produksi\./),
        ).toBeDefined();
    });

    it('shows the realisation rate with the band chips', async () => {
        await renderTrends();

        expect(screen.getByText('Extrusion · KG')).toBeDefined();
        expect(screen.getByText('105%')).toBeDefined();
        expect(screen.getByText('aktual 1.050 dari rencana 1.000 (4 SPK)')).toBeDefined();
        expect(screen.getByText('≥100%: 2')).toBeDefined();
        expect(screen.getByText('90–<100%: 1')).toBeDefined();
        expect(screen.getByText('<90%: 1')).toBeDefined();
    });

    it('shows on-time rate, weekly chart, and the note for SPK without a plan', async () => {
        await renderTrends();

        expect(screen.getByText('75%')).toBeDefined();
        expect(screen.getByText('3 dari 4 SPK selesai tepat waktu')).toBeDefined();
        expect(screen.getByTestId('weekly-chart').textContent).toBe('1 minggu');
        expect(screen.getByText('2 SPK tanpa rencana selesai tidak dinilai.')).toBeDefined();
    });

    it('explains an on-time block with no measurable SPK', async () => {
        mocked.mockResolvedValue({
            success: true,
            data: {
                ...trends,
                onTime: {
                    status: 'AVAILABLE',
                    data: {
                        completed: 1,
                        measured: 0,
                        onTime: 0,
                        late: 0,
                        withoutPlan: 1,
                        rate: null,
                        weekly: [],
                    },
                },
            },
        });
        render(<FactoryMonitorTrends />);

        expect(
            await screen.findByText('Belum ada SPK selesai yang punya rencana selesai.'),
        ).toBeDefined();
        expect(screen.queryByTestId('weekly-chart')).toBeNull();
        expect(screen.getByText('1 SPK tanpa rencana selesai tidak dinilai.')).toBeDefined();
    });

    it('shows the average output per present person with the rough-estimate note', async () => {
        await renderTrends();

        expect(screen.getByText('Packing · KG')).toBeDefined();
        expect(screen.getByText('rata-rata 12,5 KG/orang')).toBeDefined();
        expect(
            screen.getByText('Kasar: semua karyawan hadir dihitung, belum per bagian/shift.'),
        ).toBeDefined();
    });

    it('shows the empty messages when a block has no rows', async () => {
        await renderTrends({
            ...trends,
            output: { status: 'AVAILABLE', data: [] },
            downtime: {
                status: 'AVAILABLE',
                data: { ...trends.downtime.data!, topMachines: [], topReasons: [] },
            },
            affal: {
                status: 'AVAILABLE',
                data: { ...trends.affal.data!, processes: [] },
            },
            realization: { status: 'AVAILABLE', data: [] },
            outputPerPresent: {
                status: 'AVAILABLE',
                data: [{ ...trends.outputPerPresent.data![0], average: null }],
            },
        });

        expect(screen.getByText('Belum ada output pada rentang ini.')).toBeDefined();
        expect(screen.getAllByText('Tidak ada downtime pada rentang ini.')).toHaveLength(2);
        expect(
            screen.getByText('Belum ada output atau affal pada rentang ini.'),
        ).toBeDefined();
        expect(screen.getByText('Belum ada SPK selesai pada rentang ini.')).toBeDefined();
        expect(screen.getByText('belum ada data hadir')).toBeDefined();
    });

    it('hides the not-measured note when every completed SPK has a plan', async () => {
        await renderTrends({
            ...trends,
            onTime: {
                status: 'AVAILABLE',
                data: { ...trends.onTime.data!, withoutPlan: 0 },
            },
        });

        expect(screen.queryByText(/tanpa rencana selesai tidak dinilai/)).toBeNull();
        expect(screen.getByText('3 dari 4 SPK selesai tepat waktu')).toBeDefined();
    });

    it('shows the empty message for output per present when there are no series', async () => {
        await renderTrends({
            ...trends,
            outputPerPresent: { status: 'AVAILABLE', data: [] },
        });

        expect(screen.getAllByText('Belum ada output pada rentang ini.')).toHaveLength(1);
        expect(screen.queryByText('Packing · KG')).toBeNull();
    });

    it('renders the seven blocks in order', async () => {
        await renderTrends();

        const headings = screen
            .getAllByRole('heading', { level: 3 })
            .map((heading) => heading.textContent);
        expect(headings).toEqual([
            'Output harian per proses',
            'Downtime mesin',
            'Antrean tertahan',
            '% affal per proses',
            'Realisasi vs rencana SPK',
            'SPK tepat waktu',
            'Output per orang hadir',
        ]);
        expect(within(screen.getByRole('group', { name: 'Rentang hari' })).getAllByRole('button')).toHaveLength(3);
    });
});
