// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DaysOfCoverItem } from '@/services/inventory/days-of-cover';
import { MaterialDaysOfCoverCard } from '../MaterialDaysOfCoverCard';

afterEach(cleanup);

const item: DaysOfCoverItem = {
    productVariantId: 'v1',
    name: 'Tepung Terigu',
    skuCode: 'TPG-01',
    unit: 'KG',
    stockQuantity: 12.5,
    dailyConsumption: 5,
    daysOfCover: 2.46,
};

describe('MaterialDaysOfCoverCard', () => {
    it('labels the list as an estimate and shows each item with rounded days of cover', () => {
        // Arrange + Act
        render(<MaterialDaysOfCoverCard items={[item]} />);

        // Assert
        expect(screen.getByText(/Perkiraan/)).toBeTruthy();
        expect(screen.getByText('Tepung Terigu')).toBeTruthy();
        expect(screen.getByText(/TPG-01/)).toBeTruthy();
        expect(screen.getByText(/12,5 KG/)).toBeTruthy();
        expect(screen.getByText('±2,5 hari')).toBeTruthy();
    });

    it('shows the 3-day threshold in the heading', () => {
        render(<MaterialDaysOfCoverCard items={[item]} />);

        expect(screen.getByRole('heading', { name: /hampir habis/ }).textContent).toContain('3 hari');
    });

    it('shows an explicit healthy message instead of an empty list when nothing is low', () => {
        render(<MaterialDaysOfCoverCard items={[]} />);

        expect(screen.getByText('Tidak ada bahan di bawah 3 hari.')).toBeTruthy();
        expect(screen.queryByRole('list')).toBeNull();
    });
});
