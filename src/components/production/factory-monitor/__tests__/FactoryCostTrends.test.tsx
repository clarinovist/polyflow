// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRupiah } from '@/lib/utils/utils';
import type {
    CostMonthPoint,
    FactoryMonitorCosts,
} from '@/services/production/factory-monitor/types';

vi.mock('@/actions/production/factory-monitor-costs', () => ({
    getFactoryMonitorCosts: vi.fn(),
}));
vi.mock('@/components/production/factory-monitor/MonitorLineChart', () => ({
    MonitorLineChart: ({ points }: { points: unknown[] }) => (
        <div data-testid="line-chart">{points.length} bulan</div>
    ),
}));

import { getFactoryMonitorCosts } from '@/actions/production/factory-monitor-costs';
import { FactoryCostTrends } from '../FactoryCostTrends';

const mocked = vi.mocked(getFactoryMonitorCosts);
const rp = (value: number): string =>
    formatRupiah(value).replace(/\xa0/g, ' ');

const NOTE_FINISHED = 'Hanya SPK yang selesai di bulan itu.';
const NOTE_SESSION_LABOR =
    'Tenaga kerja dihitung dari jam sesi kiosk; tenant ini belum memakai biaya konversi jurnal.';
const NOTE_CONVERSION =
    'Konversi jurnal = biaya dari akun jurnal yang dipilih di Pengaturan Biaya Produksi (bisa memuat upah).';

function emptyMonth(month: string): CostMonthPoint {
    return {
        month,
        quantity: 0,
        orders: 0,
        hppPerUnit: null,
        materialPerUnit: null,
        laborPerUnit: null,
        machinePerUnit: null,
        conversionPerUnit: null,
    };
}

const costs: FactoryMonitorCosts = {
    generatedAt: '2026-12-05T00:00:00.000Z',
    months: ['2026-11', '2026-12'],
    conversionEnabled: false,
    series: [
        {
            process: 'EXTRUSION',
            unit: 'KG',
            months: [
                {
                    month: '2026-11',
                    quantity: 1000,
                    orders: 2,
                    hppPerUnit: 14000,
                    materialPerUnit: 10000,
                    laborPerUnit: 2000,
                    machinePerUnit: 1500,
                    conversionPerUnit: 0,
                },
                {
                    month: '2026-12',
                    quantity: 400,
                    orders: 1,
                    hppPerUnit: 15000,
                    materialPerUnit: 11000,
                    laborPerUnit: 2500,
                    machinePerUnit: 1500,
                    conversionPerUnit: 0,
                },
            ],
        },
        {
            process: 'PACKING',
            unit: 'PCS',
            months: [emptyMonth('2026-11'), emptyMonth('2026-12')],
        },
    ],
};

function renderCosts(data: FactoryMonitorCosts = costs) {
    mocked.mockResolvedValue({ success: true, data });
    render(<FactoryCostTrends />);
    return screen.findByText('Extrusion · Rp/KG');
}

beforeEach(() => {
    mocked.mockReset();
});

describe('FactoryCostTrends', () => {
    it('loads six months and shows Rp per unit for the latest month with output', async () => {
        await renderCosts();

        expect(mocked).toHaveBeenCalledWith({ months: 6 });
        expect(screen.getByText(rp(15000))).toBeDefined();
        expect(screen.getByText('Des 26 (bulan berjalan)')).toBeDefined();
        expect(screen.getByText('Belum ada output pada rentang ini.')).toBeDefined();
    });

    it('breaks the latest month down per unit: material, labour, machine', async () => {
        await renderCosts();

        expect(screen.getByText('Bahan')).toBeDefined();
        expect(screen.getByText(`${rp(11000)} per KG`)).toBeDefined();
        expect(screen.getByText('TK (sesi kiosk)')).toBeDefined();
        expect(screen.getByText(`${rp(2500)} per KG`)).toBeDefined();
        expect(screen.getByText('Mesin')).toBeDefined();
        expect(screen.getByText(`${rp(1500)} per KG`)).toBeDefined();
        expect(screen.queryByText('Konversi jurnal')).toBeNull();
    });

    it('explains the labour basis when journal conversion is not used', async () => {
        await renderCosts();

        expect(screen.getByText(NOTE_FINISHED)).toBeDefined();
        expect(screen.getByText(NOTE_SESSION_LABOR)).toBeDefined();
        expect(screen.queryByText(NOTE_CONVERSION)).toBeNull();
    });

    it('shows the journal conversion row and note when the tenant books it', async () => {
        const [extrusion] = costs.series;
        const withConversion: FactoryMonitorCosts = {
            ...costs,
            conversionEnabled: true,
            series: [
                {
                    ...extrusion,
                    months: [
                        extrusion.months[0],
                        { ...extrusion.months[1], conversionPerUnit: 800 },
                    ],
                },
            ],
        };
        await renderCosts(withConversion);

        expect(screen.getByText('Konversi jurnal')).toBeDefined();
        expect(screen.getByText(`${rp(800)} per KG`)).toBeDefined();
        expect(screen.getByText(NOTE_CONVERSION)).toBeDefined();
        expect(screen.queryByText(NOTE_SESSION_LABOR)).toBeNull();
    });

    it('omits the running-month note when the latest output month is earlier', async () => {
        const [extrusion] = costs.series;
        await renderCosts({
            ...costs,
            series: [
                {
                    ...extrusion,
                    months: [extrusion.months[0], emptyMonth('2026-12')],
                },
            ],
        });

        expect(screen.getByText('Nov 26')).toBeDefined();
        expect(screen.queryByText(/\(bulan berjalan\)/)).toBeNull();
    });

    it('shows the empty state when no SPK finished in the window', async () => {
        mocked.mockResolvedValue({ success: true, data: { ...costs, series: [] } });
        render(<FactoryCostTrends />);

        expect(
            await screen.findByText('Belum ada SPK selesai dalam 6 bulan terakhir.'),
        ).toBeDefined();
    });

    it('shows an honest error, then retries until the data arrives', async () => {
        mocked.mockResolvedValueOnce({
            success: false,
            error: 'Akses ditolak',
            code: 'AUTHORIZATION_ERROR',
        });
        render(<FactoryCostTrends />);

        expect((await screen.findByRole('alert')).textContent).toContain('Akses ditolak');

        mocked.mockRejectedValueOnce(new Error('network'));
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain(
                'Gagal memuat biaya produksi per unit',
            ),
        );

        mocked.mockResolvedValueOnce({ success: true, data: costs });
        fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        expect(await screen.findByText('Extrusion · Rp/KG')).toBeDefined();
    });
});
