import { rupiahForCsv } from '@/lib/utils/csv-export';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';

export type InventoryAdjustmentSortKey =
    | 'date-desc'
    | 'date-asc'
    | 'amount-desc'
    | 'amount-asc'
    | 'quantity-desc'
    | 'quantity-asc'
    | 'product-asc'
    | 'product-desc'
    | 'location-asc'
    | 'location-desc';

type Comparator = (
    a: InventoryAdjustmentReportEvent,
    b: InventoryAdjustmentReportEvent,
) => number;

const byText = (a: string, b: string) =>
    a.localeCompare(b, 'id', { sensitivity: 'base' });

const byDateDesc: Comparator = (a, b) =>
    byText(b.effectiveDate, a.effectiveDate) ||
    byText(b.recordedAt, a.recordedAt);

const byProductName: Comparator = (a, b) =>
    byText(a.productName, b.productName) ||
    byText(a.variantName, b.variantName);

const COMPARATORS: Record<InventoryAdjustmentSortKey, Comparator> = {
    'date-desc': byDateDesc,
    'date-asc': (a, b) => byDateDesc(b, a),
    'amount-desc': (a, b) => b.amount - a.amount || byDateDesc(a, b),
    'amount-asc': (a, b) => a.amount - b.amount || byDateDesc(a, b),
    'quantity-desc': (a, b) => b.quantity - a.quantity || byDateDesc(a, b),
    'quantity-asc': (a, b) => a.quantity - b.quantity || byDateDesc(a, b),
    'product-asc': (a, b) => byProductName(a, b) || byDateDesc(a, b),
    'product-desc': (a, b) => byProductName(b, a) || byDateDesc(a, b),
    'location-asc': (a, b) =>
        byText(a.locationName, b.locationName) || byDateDesc(a, b),
    'location-desc': (a, b) =>
        byText(b.locationName, a.locationName) || byDateDesc(a, b),
};

export type InventoryAdjustmentSortColumn =
    | 'date'
    | 'product'
    | 'location'
    | 'quantity'
    | 'amount';

/** The sort key a column header applies: its first direction, or the flip of the active one. */
export function nextInventoryAdjustmentSortKey(
    column: InventoryAdjustmentSortColumn,
    current: InventoryAdjustmentSortKey,
): InventoryAdjustmentSortKey {
    const firstDirection =
        column === 'product' || column === 'location' ? 'asc' : 'desc';
    const active = inventoryAdjustmentSortDirection(column, current);
    const direction = active
        ? active === 'asc'
            ? 'desc'
            : 'asc'
        : firstDirection;
    return `${column}-${direction}` as InventoryAdjustmentSortKey;
}

/** The direction a column header shows for the active sort key, or false. */
export function inventoryAdjustmentSortDirection(
    column: InventoryAdjustmentSortColumn,
    current: InventoryAdjustmentSortKey,
): 'asc' | 'desc' | false {
    const [keyColumn, direction] = current.split('-') as [
        string,
        'asc' | 'desc',
    ];
    return keyColumn === column ? direction : false;
}

/** Case-insensitive match on product, variant, location, source and journal number. */
export function searchInventoryAdjustmentEvents(
    events: readonly InventoryAdjustmentReportEvent[],
    query: string,
): InventoryAdjustmentReportEvent[] {
    const needle = query.trim().toLocaleLowerCase('id');
    if (!needle) return [...events];
    return events.filter((event) =>
        [
            event.productName,
            event.variantName,
            event.locationName,
            event.sourceLabel,
            event.journalNumber,
        ].some((field) => field.toLocaleLowerCase('id').includes(needle)),
    );
}

/** Returns a new sorted array; the input is left untouched. */
export function sortInventoryAdjustmentEvents(
    events: readonly InventoryAdjustmentReportEvent[],
    sortKey: InventoryAdjustmentSortKey,
): InventoryAdjustmentReportEvent[] {
    return [...events].sort(COMPARATORS[sortKey]);
}

export const INVENTORY_ADJUSTMENT_CSV_HEADERS = [
    'Tanggal',
    'No. Jurnal',
    'Arah',
    'Produk',
    'Varian',
    'Lokasi',
    'Qty',
    'Satuan',
    'Stok Sistem',
    'Hasil Opname',
    'Unit Cost (IDR)',
    'Dasar Biaya',
    'Nominal (IDR)',
    'Jenis Sumber',
    'Sumber',
    'Alasan',
    'Oleh',
] as const;

const optionalNumber = (value: number | null) => (value == null ? '' : value);

export function inventoryAdjustmentCsvRows(
    events: readonly InventoryAdjustmentReportEvent[],
): (string | number)[][] {
    return events.map((event) => [
        event.effectiveDate,
        event.journalNumber,
        event.direction === 'LOSS' ? 'Berkurang' : 'Bertambah',
        event.productName,
        event.variantName,
        event.locationName,
        event.quantity,
        event.unit,
        optionalNumber(event.systemQuantity),
        optionalNumber(event.countedQuantity),
        event.unitCost == null ? '' : rupiahForCsv(event.unitCost),
        event.costBasis === 'INFERRED' ? 'Diinferensikan' : 'Snapshot',
        rupiahForCsv(event.amount),
        event.sourceType === 'STOCK_OPNAME'
            ? 'Stock opname'
            : 'Penyesuaian stok',
        event.sourceLabel,
        event.reason,
        event.actorName ?? '',
    ]);
}

export function inventoryAdjustmentCsvFilename(
    accountCode: string,
    direction: InventoryAdjustmentReportEvent['direction'],
    startDate: string,
    endDate: string,
): string {
    const label =
        direction === 'LOSS'
            ? 'penyesuaian-stok-rugi'
            : 'penyesuaian-stok-laba';
    const code = accountCode ? `_${accountCode}` : '';
    return `${label}${code}_${startDate}_sd_${endDate}.csv`;
}
