import { describe, expect, it } from 'vitest';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';
import {
    formatSignedQuantity,
    formatSignedRupiah,
    signedToneClass,
    sourceHref,
    stockCardHref,
} from '../inventory-adjustment-format';
import {
    DEFAULT_RECAP_SORT,
    INVENTORY_ADJUSTMENT_RECAP_CSV_HEADERS,
    buildInventoryAdjustmentRecap,
    filterInventoryAdjustmentRecap,
    inventoryAdjustmentRecapCsvFilename,
    inventoryAdjustmentRecapCsvRows,
    nextInventoryAdjustmentRecapSort,
    sortInventoryAdjustmentRecap,
    summarizeInventoryAdjustmentRecap,
    summarizeInventoryAdjustmentRecapByUnit,
    listInventoryAdjustmentUnits,
    formatOffsetPercent,
} from '../inventory-adjustment-recap';

function event(
    overrides: Partial<InventoryAdjustmentReportEvent>,
): InventoryAdjustmentReportEvent {
    return {
        journalId: 'j1',
        journalNumber: 'JE-001',
        movementId: 'm1',
        direction: 'GAIN',
        effectiveDate: '2026-11-10',
        recordedAt: '2026-11-10T03:00:00.000Z',
        productVariantId: 'v1',
        productName: 'Sedotan',
        variantName: 'Sedotan Hitam',
        unit: 'KG',
        locationName: 'Gudang A',
        quantity: 10,
        amount: 100000,
        unitCost: 10000,
        costBasis: 'SNAPSHOT',
        sourceType: 'STOCK_OPNAME',
        sourceId: 'o1',
        sourceLabel: 'OPN-001',
        reason: 'OPN-001',
        actorName: 'Budi',
        systemQuantity: 50,
        countedQuantity: 60,
        ...overrides,
    };
}

// v1: naik-turun di lokasi yang sama (360 lebih, 355 kurang)
// v2: hanya lebih; v3: hanya kurang; v4: lebih di Gudang A, kurang di Gudang B
const events: InventoryAdjustmentReportEvent[] = [
    event({ journalId: 'a', productVariantId: 'v1', direction: 'GAIN', quantity: 360, amount: 3600, effectiveDate: '2026-11-20' }),
    event({ journalId: 'b', productVariantId: 'v1', direction: 'LOSS', quantity: 355, amount: 3550, effectiveDate: '2026-11-05' }),
    event({ journalId: 'c', productVariantId: 'v2', productName: 'Karung', variantName: 'Karung', unit: 'KARTON', direction: 'GAIN', quantity: 26, amount: 5000 }),
    event({ journalId: 'd', productVariantId: 'v3', productName: 'Tali', variantName: 'Tali Rafia', direction: 'LOSS', quantity: 4, amount: 8000 }),
    event({ journalId: 'e', productVariantId: 'v4', productName: 'Biji', variantName: 'Biji HD', direction: 'GAIN', quantity: 1, amount: 100, locationName: 'Gudang A' }),
    event({ journalId: 'f', productVariantId: 'v4', productName: 'Biji', variantName: 'Biji HD', direction: 'LOSS', quantity: 3, amount: 300, locationName: 'Gudang B' }),
];

const byId = (rows: ReturnType<typeof buildInventoryAdjustmentRecap>) =>
    Object.fromEntries(rows.map((row) => [row.productVariantId, row]));

describe('buildInventoryAdjustmentRecap', () => {
    it('nets gains and losses per product variant', () => {
        const rows = byId(buildInventoryAdjustmentRecap(events));

        expect(rows.v1).toMatchObject({
            qtyGain: 360,
            qtyLoss: 355,
            qtyNet: 5,
            amountGain: 3600,
            amountLoss: 3550,
            amountNet: 50,
            eventCount: 2,
            pattern: 'MIXED',
            isCrossLocation: false,
        });
        expect(rows.v2).toMatchObject({ pattern: 'GAIN_ONLY', amountNet: 5000, qtyLoss: 0, unit: 'KARTON' });
        expect(rows.v3).toMatchObject({ pattern: 'LOSS_ONLY', amountNet: -8000, qtyNet: -4 });
    });

    it('flags a mixed product whose surplus and shortage sit in different locations', () => {
        const rows = byId(buildInventoryAdjustmentRecap(events));

        expect(rows.v4).toMatchObject({
            pattern: 'MIXED',
            isCrossLocation: true,
            gainLocations: ['Gudang A'],
            lossLocations: ['Gudang B'],
        });
    });

    it('does not flag cross-location when one location has both directions', () => {
        const rows = buildInventoryAdjustmentRecap([
            event({ journalId: 'x', direction: 'GAIN', locationName: 'Gudang A' }),
            event({ journalId: 'y', direction: 'LOSS', locationName: 'Gudang A' }),
            event({ journalId: 'z', direction: 'LOSS', locationName: 'Gudang B' }),
        ]);

        expect(rows[0].isCrossLocation).toBe(false);
    });

    it('sorts by absolute net impact by default and keeps events in date order', () => {
        const rows = buildInventoryAdjustmentRecap(events);

        expect(rows.map((row) => row.productVariantId)).toEqual(['v3', 'v2', 'v4', 'v1']);
        expect(rows.find((row) => row.productVariantId === 'v1')?.events.map((e) => e.journalId)).toEqual(['b', 'a']);
    });

    it('rounds away floating point noise', () => {
        const rows = buildInventoryAdjustmentRecap([
            event({ journalId: 'x', quantity: 0.1, amount: 0.1 }),
            event({ journalId: 'y', quantity: 0.2, amount: 0.2 }),
        ]);

        expect(rows[0].qtyGain).toBe(0.3);
        expect(rows[0].amountGain).toBe(0.3);
    });

    it('does not mutate the input', () => {
        const input = [...events];
        const snapshot = JSON.stringify(input);

        buildInventoryAdjustmentRecap(input);

        expect(JSON.stringify(input)).toBe(snapshot);
        expect(input.map((e) => e.journalId)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    });

    it('returns no rows for no events', () => {
        expect(buildInventoryAdjustmentRecap([])).toEqual([]);
    });
});

describe('summarizeInventoryAdjustmentRecap', () => {
    it('totals match the sum of gain and loss events', () => {
        const summary = summarizeInventoryAdjustmentRecap(buildInventoryAdjustmentRecap(events));
        const gain = events.filter((e) => e.direction === 'GAIN').reduce((t, e) => t + e.amount, 0);
        const loss = events.filter((e) => e.direction === 'LOSS').reduce((t, e) => t + e.amount, 0);

        expect(summary).toMatchObject({
            totalGain: gain,
            totalLoss: loss,
            net: gain - loss,
            productCount: 4,
            mixedCount: 2,
            eventCount: 6,
        });
        expect(summary.topContributor?.productVariantId).toBe('v3');
    });

    it('has no top contributor when empty', () => {
        expect(summarizeInventoryAdjustmentRecap([])).toMatchObject({
            totalGain: 0,
            totalLoss: 0,
            net: 0,
            topContributor: null,
        });
    });
});

describe('filterInventoryAdjustmentRecap', () => {
    const rows = buildInventoryAdjustmentRecap(events);
    const ids = (list: typeof rows) => list.map((row) => row.productVariantId).sort();

    it('filters by pattern and net direction', () => {
        expect(ids(filterInventoryAdjustmentRecap(rows, 'ALL'))).toEqual(['v1', 'v2', 'v3', 'v4']);
        expect(ids(filterInventoryAdjustmentRecap(rows, 'MIXED'))).toEqual(['v1', 'v4']);
        expect(ids(filterInventoryAdjustmentRecap(rows, 'NET_LOSS'))).toEqual(['v3', 'v4']);
        expect(ids(filterInventoryAdjustmentRecap(rows, 'NET_GAIN'))).toEqual(['v1', 'v2']);
    });

    it('searches product and variant names case-insensitively', () => {
        expect(ids(filterInventoryAdjustmentRecap(rows, 'ALL', '  rafia '))).toEqual(['v3']);
        expect(ids(filterInventoryAdjustmentRecap(rows, 'MIXED', 'BIJI'))).toEqual(['v4']);
    });
});

describe('sortInventoryAdjustmentRecap', () => {
    const rows = buildInventoryAdjustmentRecap(events);
    const order = (sort: Parameters<typeof sortInventoryAdjustmentRecap>[1]) =>
        sortInventoryAdjustmentRecap(rows, sort).map((row) => row.productVariantId);

    it('sorts by numeric columns in both directions', () => {
        expect(order({ column: 'amountNet', direction: 'asc' })).toEqual(['v3', 'v4', 'v1', 'v2']);
        expect(order({ column: 'amountNet', direction: 'desc' })).toEqual(['v2', 'v1', 'v4', 'v3']);
        expect(order({ column: 'amountLoss', direction: 'desc' })).toEqual(['v3', 'v1', 'v4', 'v2']);
        expect(order({ column: 'amountGain', direction: 'desc' })[0]).toBe('v2');
    });

    it('breaks ties by product name and sorts product names', () => {
        expect(order({ column: 'eventCount', direction: 'desc' })).toEqual(['v4', 'v1', 'v2', 'v3']);
        expect(order({ column: 'product', direction: 'asc' })).toEqual(['v4', 'v2', 'v1', 'v3']);
        expect(order({ column: 'product', direction: 'desc' })).toEqual(['v3', 'v1', 'v2', 'v4']);
    });

    it('cycles header clicks', () => {
        expect(nextInventoryAdjustmentRecapSort('amountNet', DEFAULT_RECAP_SORT)).toEqual({ column: 'amountNet', direction: 'desc' });
        expect(nextInventoryAdjustmentRecapSort('product', DEFAULT_RECAP_SORT)).toEqual({ column: 'product', direction: 'asc' });
        expect(nextInventoryAdjustmentRecapSort('product', { column: 'product', direction: 'asc' })).toEqual({ column: 'product', direction: 'desc' });
        expect(nextInventoryAdjustmentRecapSort('amountNet', { column: 'amountNet', direction: 'desc' })).toEqual({ column: 'amountNet', direction: 'asc' });
    });
});

describe('recap CSV', () => {
    it('writes one row per product matching the headers', () => {
        const rows = inventoryAdjustmentRecapCsvRows(buildInventoryAdjustmentRecap(events));
        const biji = rows.find((row) => row[0] === 'Biji');

        expect(rows).toHaveLength(4);
        expect(rows.every((row) => row.length === INVENTORY_ADJUSTMENT_RECAP_CSV_HEADERS.length)).toBe(true);
        expect(biji).toEqual(['Biji', 'Biji HD', 'KG', 1, 3, -2, '100', '300', '-200', 2, 'Naik-turun', '33%', '', 'Ya', 'Gudang A', 'Gudang B']);
    });

    it('names the file by period', () => {
        expect(inventoryAdjustmentRecapCsvFilename('2026-11-01', '2026-11-30')).toBe(
            'selisih-stok-rekap-per-produk_2026-11-01_sd_2026-11-30.csv',
        );
    });
});

describe('inventory adjustment format helpers', () => {
    it('signs rupiah and quantity by direction', () => {
        expect(formatSignedRupiah(1000)).toMatch(/^\+Rp/);
        expect(formatSignedRupiah(-1000)).toMatch(/^−Rp/);
        expect(formatSignedRupiah(0)).toMatch(/^Rp/);
        expect(formatSignedQuantity(5, 'KG')).toBe('+5 KG');
        expect(formatSignedQuantity(-2.5, 'KG')).toBe('−2,5 KG');
        expect(formatSignedQuantity(0, 'KG')).toBe('0 KG');
    });

    it('picks tone and links', () => {
        expect(signedToneClass(1)).toBe('text-emerald-600');
        expect(signedToneClass(-1)).toBe('text-red-600');
        expect(signedToneClass(0)).toBe('text-muted-foreground');
        expect(sourceHref('STOCK_OPNAME', 'o1')).toBe('/warehouse/opname/o1');
        expect(sourceHref('STOCK_ADJUSTMENT', null)).toBe('/warehouse/inventory/history');
        expect(stockCardHref('v1', '2026-11-10')).toBe('/warehouse/inventory/v1?tab=ledger&startDate=2026-11-10&endDate=2026-11-10');
    });
});

describe('qty-based analysis', () => {
    const recapOf = (list: InventoryAdjustmentReportEvent[]) => buildInventoryAdjustmentRecap(list)[0];

    it('measures how much surplus and shortage cancel out by qty', () => {
        expect(byId(buildInventoryAdjustmentRecap(events)).v1.qtyOffsetRatio).toBe(0.9861);
        expect(byId(buildInventoryAdjustmentRecap(events)).v2.qtyOffsetRatio).toBe(0);
        expect(formatOffsetPercent(0.9861)).toBe('99%');
        expect(formatOffsetPercent(0)).toBe('0%');
    });

    it('flags value ≠ qty when qty is balanced but rupiah is not', () => {
        const row = recapOf([
            event({ journalId: 'x', direction: 'GAIN', quantity: 100, amount: 500_000 }),
            event({ journalId: 'y', direction: 'LOSS', quantity: 100, amount: 1_500_000 }),
        ]);
        expect(row).toMatchObject({ qtyNet: 0, amountNet: -1_000_000, qtyOffsetRatio: 1, isValueMismatch: true });
    });

    it('flags value ≠ qty when qty and rupiah point in opposite directions', () => {
        const row = recapOf([
            event({ journalId: 'x', direction: 'GAIN', quantity: 10, amount: 1_000 }),
            event({ journalId: 'y', direction: 'LOSS', quantity: 4, amount: 5_000 }),
        ]);
        expect(row).toMatchObject({ qtyNet: 6, amountNet: -4_000, isValueMismatch: true });
    });

    it('does not flag consistent valuation or single-direction products', () => {
        expect(byId(buildInventoryAdjustmentRecap(events)).v1.isValueMismatch).toBe(false);
        expect(byId(buildInventoryAdjustmentRecap(events)).v4.isValueMismatch).toBe(false);
        const lossOnly = recapOf([
            event({ journalId: 'x', direction: 'LOSS', quantity: 4, amount: 5_000 }),
        ]);
        expect(lossOnly.isValueMismatch).toBe(false);
        // balanced qty, rupiah within 80%: just rounding of cost, not a mismatch
        const close = recapOf([
            event({ journalId: 'x', direction: 'GAIN', quantity: 100, amount: 900 }),
            event({ journalId: 'y', direction: 'LOSS', quantity: 100, amount: 1_000 }),
        ]);
        expect(close.isValueMismatch).toBe(false);
    });

    it('counts value mismatches and filters them', () => {
        const rows = buildInventoryAdjustmentRecap([
            ...events,
            event({ journalId: 'm1', productVariantId: 'v9', productName: 'Mis', variantName: 'Mis', direction: 'GAIN', quantity: 50, amount: 100 }),
            event({ journalId: 'm2', productVariantId: 'v9', productName: 'Mis', variantName: 'Mis', direction: 'LOSS', quantity: 50, amount: 1_000 }),
        ]);
        expect(summarizeInventoryAdjustmentRecap(rows).valueMismatchCount).toBe(1);
        expect(filterInventoryAdjustmentRecap(rows, 'VALUE_MISMATCH').map((r) => r.productVariantId)).toEqual(['v9']);
    });

    it('summarizes qty per unit without mixing units', () => {
        const rows = buildInventoryAdjustmentRecap(events);
        expect(listInventoryAdjustmentUnits(rows)).toEqual(['KARTON', 'KG']);
        expect(summarizeInventoryAdjustmentRecapByUnit(rows)).toEqual([
            { unit: 'KARTON', qtyGain: 26, qtyLoss: 0, qtyNet: 26, productCount: 1 },
            { unit: 'KG', qtyGain: 361, qtyLoss: 362, qtyNet: -1, productCount: 3 },
        ]);
    });

    it('filters by unit and sorts by qty columns', () => {
        const rows = buildInventoryAdjustmentRecap(events);
        expect(filterInventoryAdjustmentRecap(rows, 'ALL', '', 'KARTON').map((r) => r.productVariantId)).toEqual(['v2']);
        expect(filterInventoryAdjustmentRecap(rows, 'ALL', '', 'KG')).toHaveLength(3);
        const order = (column: 'qtyGain' | 'qtyLoss' | 'qtyNet' | 'qtyOffset') =>
            sortInventoryAdjustmentRecap(rows, { column, direction: 'desc' }).map((r) => r.productVariantId);
        expect(order('qtyGain')).toEqual(['v1', 'v2', 'v4', 'v3']);
        expect(order('qtyLoss')).toEqual(['v1', 'v3', 'v4', 'v2']);
        expect(order('qtyNet')).toEqual(['v2', 'v1', 'v4', 'v3']);
        expect(order('qtyOffset')).toEqual(['v1', 'v4', 'v2', 'v3']);
    });
});
