// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MonitorBarChart } from '../MonitorBarChart';
import { MonitorLineChart } from '../MonitorLineChart';
import { OnTimeWeeklyChart } from '../OnTimeWeeklyChart';

describe('factory monitor charts', () => {
    it('lists each bar in the screen-reader list with its formatted value', () => {
        render(
            <MonitorBarChart
                points={[
                    { label: '3 Des', value: 1000 },
                    { label: '4 Des', value: 500 },
                ]}
                color="#6366f1"
                seriesName="Output"
                formatValue={(value) => `${value} KG`}
            />,
        );

        expect(screen.getByText('3 Des: 1000 KG')).toBeDefined();
        expect(screen.getByText('4 Des: 500 KG')).toBeDefined();
    });

    it('marks a missing line point as no data instead of zero', () => {
        render(
            <MonitorLineChart
                points={[
                    { label: '3 Des', value: null },
                    { label: '4 Des', value: 12.5 },
                ]}
                color="#0ea5e9"
                seriesName="% affal"
                formatValue={(value) => `${value}%`}
                referenceLines={[
                    { value: 10, label: 'Peringatan 10%', color: '#f59e0b' },
                ]}
            />,
        );

        expect(screen.getByText('3 Des: tidak ada data')).toBeDefined();
        expect(screen.getByText('4 Des: 12.5%')).toBeDefined();
    });

    it('lists weekly on-time and late counts by week start', () => {
        render(
            <OnTimeWeeklyChart
                points={[{ label: '30 Nov', onTime: 3, late: 1 }]}
            />,
        );

        expect(screen.getByText('30 Nov: 3 tepat waktu, 1 terlambat')).toBeDefined();
    });
});
