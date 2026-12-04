import { describe, expect, it } from 'vitest';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';
import {
    INVENTORY_ADJUSTMENT_CSV_HEADERS,
    inventoryAdjustmentCsvFilename,
    inventoryAdjustmentCsvRows,
    inventoryAdjustmentSortDirection,
    nextInventoryAdjustmentSortKey,
    searchInventoryAdjustmentEvents,
    sortInventoryAdjustmentEvents,
} from '../inventory-adjustment-table';

function event(
    overrides: Partial<InventoryAdjustmentReportEvent>,
): InventoryAdjustmentReportEvent {
    return {
        journalId: 'j1',
        journalNumber: 'JE-001',
        movementId: 'm1',
        direction: 'LOSS',
        effectiveDate: '2026-11-10',
        recordedAt: '2026-11-10T03:00:00.000Z',
        productVariantId: 'v1',
        productName: 'Biji Plastik',
        variantName: 'Biji Plastik',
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
        countedQuantity: 40,
        ...overrides,
    };
}

const events = [
    event({ journalId: 'a', effectiveDate: '2026-11-05', amount: 300, quantity: 1, productName: 'Tali', locationName: 'Gudang B' }),
    event({ journalId: 'b', effectiveDate: '2026-11-20', amount: 100, quantity: 5, productName: 'benang', locationName: 'Gudang C' }),
    event({ journalId: 'c', effectiveDate: '2026-11-12', amount: 200, quantity: 3, productName: 'Karung', locationName: 'gudang a' }),
];

const ids = (list: InventoryAdjustmentReportEvent[]) => list.map((e) => e.journalId);

describe('sortInventoryAdjustmentEvents', () => {
    it('sorts by date newest and oldest first', () => {
        expect(ids(sortInventoryAdjustmentEvents(events, 'date-desc'))).toEqual(['b', 'c', 'a']);
        expect(ids(sortInventoryAdjustmentEvents(events, 'date-asc'))).toEqual(['a', 'c', 'b']);
    });

    it('sorts by amount in both directions', () => {
        expect(ids(sortInventoryAdjustmentEvents(events, 'amount-desc'))).toEqual(['a', 'c', 'b']);
        expect(ids(sortInventoryAdjustmentEvents(events, 'amount-asc'))).toEqual(['b', 'c', 'a']);
    });

    it('sorts by quantity largest first', () => {
        expect(ids(sortInventoryAdjustmentEvents(events, 'quantity-desc'))).toEqual(['b', 'c', 'a']);
    });

    it('sorts product and location case-insensitively', () => {
        expect(ids(sortInventoryAdjustmentEvents(events, 'product-asc'))).toEqual(['b', 'c', 'a']);
        expect(ids(sortInventoryAdjustmentEvents(events, 'location-asc'))).toEqual(['c', 'a', 'b']);
    });

    it('breaks ties by newest date and does not mutate input', () => {
        const tied = [
            event({ journalId: 'old', amount: 50, effectiveDate: '2026-11-01' }),
            event({ journalId: 'new', amount: 50, effectiveDate: '2026-11-30' }),
        ];
        const snapshot = ids(tied);
        expect(ids(sortInventoryAdjustmentEvents(tied, 'amount-desc'))).toEqual(['new', 'old']);
        expect(ids(tied)).toEqual(snapshot);
    });
});

describe('inventoryAdjustmentCsvRows', () => {
    it('maps every event to a row matching the headers', () => {
        const [row] = inventoryAdjustmentCsvRows([event({ unitCost: 10000.6, amount: 100005.4 })]);
        expect(row).toHaveLength(INVENTORY_ADJUSTMENT_CSV_HEADERS.length);
        expect(row).toEqual([
            '2026-11-10', 'JE-001', 'Berkurang', 'Biji Plastik', 'Biji Plastik', 'Gudang A',
            10, 'KG', 50, 40, '10001', 'Snapshot', '100005', 'Stock opname', 'OPN-001', 'OPN-001', 'Budi',
        ]);
    });

    it('leaves optional fields blank for plain adjustments with inferred cost', () => {
        const [row] = inventoryAdjustmentCsvRows([
            event({
                direction: 'GAIN', unitCost: null, costBasis: 'INFERRED', sourceType: 'STOCK_ADJUSTMENT',
                systemQuantity: null, countedQuantity: null, actorName: null,
            }),
        ]);
        expect(row[2]).toBe('Bertambah');
        expect(row[8]).toBe('');
        expect(row[9]).toBe('');
        expect(row[10]).toBe('');
        expect(row[11]).toBe('Diinferensikan');
        expect(row[13]).toBe('Penyesuaian stok');
        expect(row[16]).toBe('');
    });
});

describe('inventoryAdjustmentCsvFilename', () => {
    it('names the file by direction, account and period', () => {
        expect(inventoryAdjustmentCsvFilename('8-203', 'LOSS', '2026-11-01', '2026-11-30'))
            .toBe('penyesuaian-stok-rugi_8-203_2026-11-01_sd_2026-11-30.csv');
        expect(inventoryAdjustmentCsvFilename('', 'GAIN', '2026-11-01', '2026-11-30'))
            .toBe('penyesuaian-stok-laba_2026-11-01_sd_2026-11-30.csv');
    });
});

describe('descending text and ascending quantity sorts', () => {
    it('sorts product and location Z–A and quantity smallest first', () => {
        expect(ids(sortInventoryAdjustmentEvents(events, 'product-desc'))).toEqual(['a', 'c', 'b']);
        expect(ids(sortInventoryAdjustmentEvents(events, 'location-desc'))).toEqual(['b', 'a', 'c']);
        expect(ids(sortInventoryAdjustmentEvents(events, 'quantity-asc'))).toEqual(['a', 'c', 'b']);
    });
});

describe('column header sorting', () => {
    it('starts text columns A–Z and number/date columns largest first', () => {
        expect(nextInventoryAdjustmentSortKey('product', 'date-desc')).toBe('product-asc');
        expect(nextInventoryAdjustmentSortKey('location', 'date-desc')).toBe('location-asc');
        expect(nextInventoryAdjustmentSortKey('amount', 'date-desc')).toBe('amount-desc');
        expect(nextInventoryAdjustmentSortKey('quantity', 'date-desc')).toBe('quantity-desc');
    });

    it('flips the active column', () => {
        expect(nextInventoryAdjustmentSortKey('date', 'date-desc')).toBe('date-asc');
        expect(nextInventoryAdjustmentSortKey('date', 'date-asc')).toBe('date-desc');
        expect(nextInventoryAdjustmentSortKey('product', 'product-asc')).toBe('product-desc');
    });

    it('reports the direction only for the active column', () => {
        expect(inventoryAdjustmentSortDirection('amount', 'amount-asc')).toBe('asc');
        expect(inventoryAdjustmentSortDirection('date', 'amount-asc')).toBe(false);
    });
});

describe('searchInventoryAdjustmentEvents', () => {
    it('matches product, location and source case-insensitively', () => {
        expect(ids(searchInventoryAdjustmentEvents(events, 'TALI'))).toEqual(['a']);
        expect(ids(searchInventoryAdjustmentEvents(events, 'gudang a'))).toEqual(['c']);
        expect(ids(searchInventoryAdjustmentEvents(events, 'opn-001'))).toEqual(['a', 'b', 'c']);
    });

    it('returns a copy of everything for a blank query', () => {
        const result = searchInventoryAdjustmentEvents(events, '   ');
        expect(ids(result)).toEqual(['a', 'b', 'c']);
        expect(result).not.toBe(events);
    });
});
