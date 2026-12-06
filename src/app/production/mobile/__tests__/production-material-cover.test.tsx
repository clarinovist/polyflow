// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProductionMaterialCoverSection } from '../production-home-parts';

afterEach(cleanup);

describe('ProductionMaterialCoverSection', () => {
    it('lists low-cover materials as an estimate for the factory head', () => {
        render(
            <ProductionMaterialCoverSection
                cover={{
                    status: 'AVAILABLE',
                    data: {
                        items: [
                            {
                                productVariantId: 'v1',
                                name: 'Resin Dasar',
                                skuCode: 'RSN-1',
                                unit: 'KG',
                                stockQuantity: 4,
                                dailyConsumption: 2,
                                daysOfCover: 2,
                            },
                        ],
                    },
                }}
            />,
        );

        expect(screen.getByText('Resin Dasar')).toBeTruthy();
        expect(screen.getByText(/Perkiraan/)).toBeTruthy();
    });

    it('marks the section unavailable instead of showing zero when the read failed', () => {
        render(
            <ProductionMaterialCoverSection cover={{ status: 'UNAVAILABLE', data: null }} />,
        );

        expect(
            screen.getByText('Bahan hampir habis tidak tersedia. Nilai tidak diganti dengan nol.'),
        ).toBeTruthy();
    });
});
