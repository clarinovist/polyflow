import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    CostingService,
    type PeriodCostReport,
    type ProductionCost,
} from '@/services/accounting/costing-service';
import { ValidationError } from '@/lib/errors/errors';
import { getWibMonthBounds } from '@/lib/utils/timezone';
import {
    buildCostSeries,
    listRecentMonths,
    readFactoryMonitorCosts,
    type FactoryCostMonth,
    type FactoryCostRow,
} from '../cost-trends';

vi.mock('@/services/accounting/costing-service', () => ({
    CostingService: { getPeriodCostReport: vi.fn() },
}));

const NOW = new Date('2026-01-15T03:00:00Z');

function row(
    quantityProduced: number,
    totalCost: number,
    extra: Partial<FactoryCostRow> = {},
): FactoryCostRow {
    return {
        materialCost: totalCost,
        laborCost: 0,
        machineCost: 0,
        overheadCost: 0,
        totalCost,
        quantityProduced,
        category: 'MIXING',
        unit: 'KG',
        ...extra,
    };
}

function month(key: string, ...costs: FactoryCostRow[]): FactoryCostMonth {
    return { month: key, costs };
}

function productionCost(
    productionOrderId: string,
    quantityProduced: number,
    totalCost: number,
): ProductionCost {
    return {
        productionOrderId,
        orderNumber: `SPK-${productionOrderId}`,
        status: 'COMPLETED',
        materialCost: totalCost,
        machineCost: 0,
        laborCost: 0,
        overheadCost: 0,
        totalCost,
        quantityProduced,
        unitCost: quantityProduced > 0 ? totalCost / quantityProduced : 0,
    };
}

function periodReport(
    costs: ProductionCost[],
    enabled = false,
): PeriodCostReport {
    return {
        costs,
        conversion: {
            enabled,
            pool: 0,
            allocated: 0,
            unallocated: 0,
            byAccount: [],
        },
    };
}

function fakeDb(
    orders: Array<{ id: string; category: string; unit: string }> = [],
) {
    const findMany = vi.fn().mockResolvedValue(
        orders.map((order) => ({
            id: order.id,
            bom: {
                category: order.category,
                productVariant: { primaryUnit: order.unit },
            },
        })),
    );
    const db = {
        productionOrder: { findMany },
    } as unknown as Pick<PrismaClient, 'productionOrder'>;
    return { db, findMany };
}

describe('listRecentMonths', () => {
    it('lists the requested months oldest first across a year boundary', () => {
        expect(listRecentMonths(6, NOW)).toEqual([
            '2025-08',
            '2025-09',
            '2025-10',
            '2025-11',
            '2025-12',
            '2026-01',
        ]);
    });

    it('takes the running month from the WIB calendar, not UTC', () => {
        // 2026-01-31 18:00 UTC is already 2026-02-01 in WIB.
        expect(
            listRecentMonths(2, new Date('2026-01-31T18:00:00Z')),
        ).toEqual(['2026-01', '2026-02']);
    });

});

describe('buildCostSeries', () => {
    it('keeps units of one process apart so KG and BAL are never summed', () => {
        const series = buildCostSeries([
            month(
                '2026-01',
                row(10, 100, { unit: 'KG' }),
                row(5, 50, { unit: 'BAL' }),
            ),
        ]);

        expect(series.map((s) => s.unit)).toEqual(['KG', 'BAL']);
        expect(series[0].months[0]).toMatchObject({ quantity: 10, orders: 1 });
        expect(series[1].months[0]).toMatchObject({ quantity: 5, orders: 1 });
    });

    it('weights per-unit cost by quantity instead of averaging row unit costs', () => {
        // Row unit costs are 100 and 10. Weighted: 190 / 10 = 19. Average: 55.
        const series = buildCostSeries([
            month('2026-01', row(1, 100), row(9, 90)),
        ]);

        expect(series[0].months[0]).toMatchObject({
            quantity: 10,
            orders: 2,
            hppPerUnit: 19,
        });
    });

    it('rounds per-unit values to two decimals', () => {
        const series = buildCostSeries([month('2026-01', row(3, 1000))]);

        expect(series[0].months[0].hppPerUnit).toBe(333.33);
    });

    it('emits every month, with zero quantity and null per-unit values when a series has no output', () => {
        const series = buildCostSeries([
            month('2025-12', row(4, 40, { unit: 'BAL' })),
            month('2026-01', row(10, 100)),
        ]);

        const kg = series.find((s) => s.unit === 'KG');
        expect(kg?.months[0]).toMatchObject({
            quantity: 0,
            orders: 0,
            hppPerUnit: null,
            conversionPerUnit: null,
        });
        expect(kg?.months[1]).toMatchObject({ quantity: 10, hppPerUnit: 10 });
    });

    it('drops rows with zero quantity entirely, including their cost and order count', () => {
        const series = buildCostSeries([
            month('2026-01', row(0, 500), row(4, 40)),
        ]);

        expect(series[0].months[0]).toMatchObject({
            quantity: 4,
            orders: 1,
            hppPerUnit: 10,
        });
    });

    it('omits a series whose rows all have zero quantity', () => {
        const series = buildCostSeries([
            month('2026-01', row(0, 500, { category: 'PACKING' })),
        ]);

        expect(series).toEqual([]);
    });

    it('uses totalCost for HPP and overheadCost for conversion per unit', () => {
        const series = buildCostSeries([
            month(
                '2026-01',
                row(10, 150, { materialCost: 120, overheadCost: 30 }),
            ),
        ]);

        expect(series[0].months[0]).toMatchObject({
            hppPerUnit: 15,
            materialPerUnit: 12,
            conversionPerUnit: 3,
        });
    });

    it('orders series by process rank, then quantity descending, then unit', () => {
        const series = buildCostSeries([
            month(
                '2026-01',
                row(100, 1, { category: 'OTHER', unit: 'KG' }),
                row(1, 1, { category: 'PACKING', unit: 'PCS' }),
                row(5, 1, { category: 'EXTRUSION', unit: 'KG' }),
                row(2, 1, { category: 'MIXING', unit: 'KG' }),
                row(9, 1, { category: 'MIXING', unit: 'BAL' }),
                row(5, 1, { category: 'EXTRUSION', unit: 'BAL' }),
            ),
        ]);

        expect(series.map((s) => `${s.process}|${s.unit}`)).toEqual([
            'MIXING|BAL',
            'MIXING|KG',
            'EXTRUSION|BAL',
            'EXTRUSION|KG',
            'PACKING|PCS',
            'OTHER|KG',
        ]);
    });
});

describe('readFactoryMonitorCosts', () => {
    it.each([0, 13, 1.5, Number.NaN])(
        'rejects a month count of %s before reading any month',
        async (months) => {
            const costReport = vi.fn();
            const { db, findMany } = fakeDb();

            const error = await readFactoryMonitorCosts(db, {
                months,
                costReport,
            }).catch((caught: unknown) => caught);

            expect(error).toBeInstanceOf(ValidationError);
            expect(error).toHaveProperty(
                'message',
                'Rentang bulan tidak didukung',
            );
            expect(costReport).not.toHaveBeenCalled();
            expect(findMany).not.toHaveBeenCalled();
        },
    );

    it('reads each month with WIB bounds and joins process and unit from the BOM', async () => {
        const costReport = vi
            .fn()
            .mockResolvedValue(periodReport([productionCost('spk-1', 10, 100)]));
        const { db } = fakeDb([
            { id: 'spk-1', category: 'MIXING', unit: 'BAL' },
        ]);

        const result = await readFactoryMonitorCosts(db, {
            months: 2,
            now: NOW,
            costReport,
        });

        const december = getWibMonthBounds(2025, 12);
        const january = getWibMonthBounds(2026, 1);
        expect(costReport.mock.calls).toEqual([
            [december.start, december.end],
            [january.start, january.end],
        ]);
        expect(result.months).toEqual(['2025-12', '2026-01']);
        expect(result.series).toHaveLength(1);
        expect(result.series[0]).toMatchObject({
            process: 'MIXING',
            unit: 'BAL',
        });
        expect(result.series[0].months[1]).toMatchObject({
            quantity: 10,
            hppPerUnit: 10,
        });
    });

    it('counts only SPK completed in the month, never running ones', async () => {
        const running = { ...productionCost('spk-run', 50, 9000), status: 'IN_PROGRESS' };
        const costReport = vi
            .fn()
            .mockResolvedValue(
                periodReport([productionCost('spk-1', 10, 100), running]),
            );
        const { db, findMany } = fakeDb([
            { id: 'spk-1', category: 'MIXING', unit: 'KG' },
        ]);

        const result = await readFactoryMonitorCosts(db, {
            months: 1,
            now: NOW,
            costReport,
        });

        expect(result.series[0].months[0]).toMatchObject({
            quantity: 10,
            orders: 1,
            hppPerUnit: 10,
        });
        expect(findMany.mock.calls[0][0].where.id.in).toEqual(['spk-1']);
    });

    it('queries each order id once, deduplicated across months', async () => {
        const costReport = vi
            .fn()
            .mockResolvedValueOnce(
                periodReport([
                    productionCost('spk-1', 4, 40),
                    productionCost('spk-2', 2, 20),
                ]),
            )
            .mockResolvedValueOnce(
                periodReport([productionCost('spk-1', 4, 40)]),
            );
        const { db, findMany } = fakeDb([
            { id: 'spk-1', category: 'MIXING', unit: 'KG' },
            { id: 'spk-2', category: 'MIXING', unit: 'KG' },
        ]);

        await readFactoryMonitorCosts(db, { months: 2, now: NOW, costReport });

        expect(findMany).toHaveBeenCalledTimes(1);
        expect(findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: { in: ['spk-1', 'spk-2'] } },
            }),
        );
    });

    it('skips the order lookup and returns no series when no month has cost rows', async () => {
        const costReport = vi.fn().mockResolvedValue(periodReport([]));
        const { db, findMany } = fakeDb();

        const result = await readFactoryMonitorCosts(db, {
            months: 3,
            now: NOW,
            costReport,
        });

        expect(findMany).not.toHaveBeenCalled();
        expect(result.series).toEqual([]);
        expect(result.months).toHaveLength(3);
    });

    it('keeps cost rows whose order cannot be joined under OTHER with a placeholder unit', async () => {
        const costReport = vi
            .fn()
            .mockResolvedValue(periodReport([productionCost('spk-gone', 5, 50)]));
        const { db } = fakeDb();

        const result = await readFactoryMonitorCosts(db, {
            months: 1,
            now: NOW,
            costReport,
        });

        expect(result.series).toEqual([
            expect.objectContaining({ process: 'OTHER', unit: 'TANPA SATUAN' }),
        ]);
    });

    it.each([
        { label: 'one month enables it', flags: [false, true], expected: true },
        { label: 'no month enables it', flags: [false, false], expected: false },
    ])('marks conversionEnabled when $label', async ({ flags, expected }) => {
        const costReport = vi.fn();
        flags.forEach((enabled) =>
            costReport.mockResolvedValueOnce(periodReport([], enabled)),
        );
        const { db } = fakeDb();

        const result = await readFactoryMonitorCosts(db, {
            months: 2,
            now: NOW,
            costReport,
        });

        expect(result.conversionEnabled).toBe(expected);
    });

    it('defaults to six months and the current clock when options are omitted', async () => {
        const costReport = vi.fn().mockResolvedValue(periodReport([]));
        const { db } = fakeDb();
        const before = Date.now();

        const result = await readFactoryMonitorCosts(db, { costReport });

        expect(result.months).toHaveLength(6);
        expect(Date.parse(result.generatedAt)).toBeGreaterThanOrEqual(before);
    });

    describe('default cost report', () => {
        beforeEach(() => {
            vi.mocked(CostingService.getPeriodCostReport).mockReset();
        });

        it('reads the period cost report of CostingService when no reader is injected', async () => {
            vi.mocked(CostingService.getPeriodCostReport).mockResolvedValue(
                periodReport([]),
            );
            const { db } = fakeDb();

            await readFactoryMonitorCosts(db, { months: 1, now: NOW });

            const january = getWibMonthBounds(2026, 1);
            expect(CostingService.getPeriodCostReport).toHaveBeenCalledWith(
                january.start,
                january.end,
            );
        });
    });
});
