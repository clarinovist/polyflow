import { rupiahForCsv } from '@/lib/utils/csv-export';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';

/** GAIN_ONLY / LOSS_ONLY, or MIXED when a product went both up and down in the period. */
export type InventoryAdjustmentPattern = 'GAIN_ONLY' | 'LOSS_ONLY' | 'MIXED';

export interface InventoryAdjustmentProductRecap {
    productVariantId: string;
    productName: string;
    variantName: string;
    unit: string;
    qtyGain: number;
    qtyLoss: number;
    qtyNet: number;
    amountGain: number;
    amountLoss: number;
    amountNet: number;
    eventCount: number;
    pattern: InventoryAdjustmentPattern;
    /** MIXED, and some location only gained while another only lost: a likely mis-located count. */
    isCrossLocation: boolean;
    gainLocations: string[];
    lossLocations: string[];
    events: InventoryAdjustmentReportEvent[];
}

export interface InventoryAdjustmentRecapSummary {
    totalGain: number;
    totalLoss: number;
    net: number;
    productCount: number;
    mixedCount: number;
    eventCount: number;
    topContributor: InventoryAdjustmentProductRecap | null;
}

export type InventoryAdjustmentRecapFilter =
    | 'ALL'
    | 'MIXED'
    | 'NET_LOSS'
    | 'NET_GAIN';

export type InventoryAdjustmentRecapSortColumn =
    | 'impact'
    | 'product'
    | 'amountGain'
    | 'amountLoss'
    | 'amountNet'
    | 'eventCount';

export interface InventoryAdjustmentRecapSort {
    column: InventoryAdjustmentRecapSortColumn;
    direction: 'asc' | 'desc';
}

export const DEFAULT_RECAP_SORT: InventoryAdjustmentRecapSort = {
    column: 'impact',
    direction: 'desc',
};

const MONEY_PRECISION = 100;
const QUANTITY_PRECISION = 10_000;

const round = (value: number, precision: number) =>
    Math.round(value * precision) / precision;
const roundMoney = (value: number) => round(value, MONEY_PRECISION);
const roundQuantity = (value: number) => round(value, QUANTITY_PRECISION);

const byText = (a: string, b: string) =>
    a.localeCompare(b, 'id', { sensitivity: 'base' });

const uniqueSorted = (values: readonly string[]) =>
    [...new Set(values)].sort(byText);

function patternOf(
    hasGain: boolean,
    hasLoss: boolean,
): InventoryAdjustmentPattern {
    if (hasGain && hasLoss) return 'MIXED';
    return hasGain ? 'GAIN_ONLY' : 'LOSS_ONLY';
}

function isCrossLocation(
    gainLocations: readonly string[],
    lossLocations: readonly string[],
): boolean {
    const hasGainOnlyLocation = gainLocations.some(
        (location) => !lossLocations.includes(location),
    );
    const hasLossOnlyLocation = lossLocations.some(
        (location) => !gainLocations.includes(location),
    );
    return hasGainOnlyLocation && hasLossOnlyLocation;
}

function recapOf(
    events: readonly InventoryAdjustmentReportEvent[],
): InventoryAdjustmentProductRecap {
    const gains = events.filter((event) => event.direction === 'GAIN');
    const losses = events.filter((event) => event.direction === 'LOSS');
    const sum = (
        list: readonly InventoryAdjustmentReportEvent[],
        pick: (event: InventoryAdjustmentReportEvent) => number,
    ) => list.reduce((total, event) => total + pick(event), 0);

    const qtyGain = roundQuantity(sum(gains, (event) => event.quantity));
    const qtyLoss = roundQuantity(sum(losses, (event) => event.quantity));
    const amountGain = roundMoney(sum(gains, (event) => event.amount));
    const amountLoss = roundMoney(sum(losses, (event) => event.amount));
    const gainLocations = uniqueSorted(gains.map((e) => e.locationName));
    const lossLocations = uniqueSorted(losses.map((e) => e.locationName));
    const pattern = patternOf(gains.length > 0, losses.length > 0);
    const first = events[0];

    return {
        productVariantId: first.productVariantId,
        productName: first.productName,
        variantName: first.variantName,
        unit: first.unit,
        qtyGain,
        qtyLoss,
        qtyNet: roundQuantity(qtyGain - qtyLoss),
        amountGain,
        amountLoss,
        amountNet: roundMoney(amountGain - amountLoss),
        eventCount: events.length,
        pattern,
        isCrossLocation:
            pattern === 'MIXED' &&
            isCrossLocation(gainLocations, lossLocations),
        gainLocations,
        lossLocations,
        events: [...events].sort(
            (a, b) =>
                byText(a.effectiveDate, b.effectiveDate) ||
                byText(a.recordedAt, b.recordedAt),
        ),
    };
}

/** One row per product variant, gains and losses netted; input is left untouched. */
export function buildInventoryAdjustmentRecap(
    events: readonly InventoryAdjustmentReportEvent[],
): InventoryAdjustmentProductRecap[] {
    // Local grouping map; the caller's events are never mutated.
    const groups = new Map<string, InventoryAdjustmentReportEvent[]>();
    for (const event of events) {
        groups.set(event.productVariantId, [
            ...(groups.get(event.productVariantId) ?? []),
            event,
        ]);
    }
    return sortInventoryAdjustmentRecap(
        [...groups.values()].map(recapOf),
        DEFAULT_RECAP_SORT,
    );
}

export function summarizeInventoryAdjustmentRecap(
    rows: readonly InventoryAdjustmentProductRecap[],
): InventoryAdjustmentRecapSummary {
    const totalGain = roundMoney(
        rows.reduce((total, row) => total + row.amountGain, 0),
    );
    const totalLoss = roundMoney(
        rows.reduce((total, row) => total + row.amountLoss, 0),
    );
    const [topContributor = null] = sortInventoryAdjustmentRecap(
        rows,
        DEFAULT_RECAP_SORT,
    );
    return {
        totalGain,
        totalLoss,
        net: roundMoney(totalGain - totalLoss),
        productCount: rows.length,
        mixedCount: rows.filter((row) => row.pattern === 'MIXED').length,
        eventCount: rows.reduce((total, row) => total + row.eventCount, 0),
        topContributor,
    };
}

const RECAP_FILTERS: Record<
    InventoryAdjustmentRecapFilter,
    (row: InventoryAdjustmentProductRecap) => boolean
> = {
    ALL: () => true,
    MIXED: (row) => row.pattern === 'MIXED',
    NET_LOSS: (row) => row.amountNet < 0,
    NET_GAIN: (row) => row.amountNet > 0,
};

export function filterInventoryAdjustmentRecap(
    rows: readonly InventoryAdjustmentProductRecap[],
    filter: InventoryAdjustmentRecapFilter,
    query = '',
): InventoryAdjustmentProductRecap[] {
    const needle = query.trim().toLocaleLowerCase('id');
    return rows.filter(
        (row) =>
            RECAP_FILTERS[filter](row) &&
            (!needle ||
                [row.productName, row.variantName].some((field) =>
                    field.toLocaleLowerCase('id').includes(needle),
                )),
    );
}

const RECAP_VALUES: Record<
    Exclude<InventoryAdjustmentRecapSortColumn, 'product'>,
    (row: InventoryAdjustmentProductRecap) => number
> = {
    impact: (row) => Math.abs(row.amountNet),
    amountGain: (row) => row.amountGain,
    amountLoss: (row) => row.amountLoss,
    amountNet: (row) => row.amountNet,
    eventCount: (row) => row.eventCount,
};

const byProductName = (
    a: InventoryAdjustmentProductRecap,
    b: InventoryAdjustmentProductRecap,
) =>
    byText(a.productName, b.productName) ||
    byText(a.variantName, b.variantName);

/** Returns a new sorted array; ties fall back to product name A–Z. */
export function sortInventoryAdjustmentRecap(
    rows: readonly InventoryAdjustmentProductRecap[],
    sort: InventoryAdjustmentRecapSort,
): InventoryAdjustmentProductRecap[] {
    const sign = sort.direction === 'asc' ? 1 : -1;
    const { column } = sort;
    if (column === 'product') {
        return [...rows].sort((a, b) => sign * byProductName(a, b));
    }
    const value = RECAP_VALUES[column];
    return [...rows].sort(
        (a, b) => sign * (value(a) - value(b)) || byProductName(a, b),
    );
}

/** Header click: flip the active column, otherwise start text A–Z and numbers largest first. */
export function nextInventoryAdjustmentRecapSort(
    column: InventoryAdjustmentRecapSortColumn,
    current: InventoryAdjustmentRecapSort,
): InventoryAdjustmentRecapSort {
    if (current.column === column) {
        return {
            column,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
        };
    }
    return { column, direction: column === 'product' ? 'asc' : 'desc' };
}

export const INVENTORY_ADJUSTMENT_PATTERN_LABELS: Record<
    InventoryAdjustmentPattern,
    string
> = {
    GAIN_ONLY: 'Lebih',
    LOSS_ONLY: 'Kurang',
    MIXED: 'Naik-turun',
};

export const INVENTORY_ADJUSTMENT_RECAP_CSV_HEADERS = [
    'Produk',
    'Varian',
    'Satuan',
    'Qty Lebih',
    'Qty Kurang',
    'Qty Bersih',
    'Lebih (IDR)',
    'Kurang (IDR)',
    'Bersih (IDR)',
    'Kejadian',
    'Pola',
    'Beda Lokasi',
    'Lokasi Lebih',
    'Lokasi Kurang',
] as const;

export function inventoryAdjustmentRecapCsvRows(
    rows: readonly InventoryAdjustmentProductRecap[],
): (string | number)[][] {
    return rows.map((row) => [
        row.productName,
        row.variantName,
        row.unit,
        row.qtyGain,
        row.qtyLoss,
        row.qtyNet,
        rupiahForCsv(row.amountGain),
        rupiahForCsv(row.amountLoss),
        rupiahForCsv(row.amountNet),
        row.eventCount,
        INVENTORY_ADJUSTMENT_PATTERN_LABELS[row.pattern],
        row.isCrossLocation ? 'Ya' : '',
        row.gainLocations.join('; '),
        row.lossLocations.join('; '),
    ]);
}

export function inventoryAdjustmentRecapCsvFilename(
    startDate: string,
    endDate: string,
): string {
    return `selisih-stok-rekap-per-produk_${startDate}_sd_${endDate}.csv`;
}
