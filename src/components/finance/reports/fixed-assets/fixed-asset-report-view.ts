/**
 * Tampilan laporan Daftar Aset Tetap (murni): mengurutkan kartu aset dan
 * memilih tampilan per akun atau satu daftar tanpa kelompok. Data laporan
 * dari server tidak pernah diubah.
 */
import type {
    FixedAssetReport,
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';

export type SortKey =
    | 'assetCode'
    | 'name'
    | 'locationName'
    | 'purchaseDate'
    | 'purchaseValue'
    | 'monthlyDepreciation'
    | 'accumulatedDepreciation'
    | 'bookValue'
    | 'remainingMonths';

export type SortDirection = 'asc' | 'desc';

export interface SortState {
    key: SortKey;
    direction: SortDirection;
}

export const DEFAULT_SORT: SortState = { key: 'assetCode', direction: 'asc' };

export interface ReportSection {
    key: string;
    /** Judul kelompok akun; null bila tampilan tanpa kelompok. */
    title: string | null;
    rows: FixedAssetReportRow[];
    /** Subtotal kelompok; null bila tampilan tanpa kelompok. */
    subtotal: FixedAssetTotals | null;
}

export interface ReportView {
    sections: ReportSection[];
    grandTotal: FixedAssetTotals;
}

const TEXT_KEYS: readonly SortKey[] = ['assetCode', 'name', 'locationName'];
const UNGROUPED_KEY = 'all';

/** Kolom teks mulai A-Z; kolom angka/tanggal mulai dari terbesar/terbaru. */
export function nextSort(current: SortState, key: SortKey): SortState {
    if (current.key === key) {
        return {
            key,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
        };
    }
    return { key, direction: TEXT_KEYS.includes(key) ? 'asc' : 'desc' };
}

function compareText(a: string, b: string): number {
    return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
}

function compareValue(
    a: FixedAssetReportRow,
    b: FixedAssetReportRow,
    key: Exclude<SortKey, 'locationName'>,
): number {
    if (key === 'assetCode' || key === 'name') {
        return compareText(a[key], b[key]);
    }
    if (key === 'purchaseDate') {
        return (
            new Date(a.purchaseDate).getTime() -
            new Date(b.purchaseDate).getTime()
        );
    }
    return a[key] - b[key];
}

function compareByKey(
    a: FixedAssetReportRow,
    b: FixedAssetReportRow,
    sort: SortState,
): number {
    const sign = sort.direction === 'asc' ? 1 : -1;
    if (sort.key === 'locationName') {
        // Lokasi kosong selalu di bawah, apa pun arah urutannya.
        if (a.locationName === null && b.locationName === null) return 0;
        if (a.locationName === null) return 1;
        if (b.locationName === null) return -1;
        return sign * compareText(a.locationName, b.locationName);
    }
    return sign * compareValue(a, b, sort.key);
}

export function sortRows(
    rows: readonly FixedAssetReportRow[],
    sort: SortState,
): FixedAssetReportRow[] {
    return [...rows].sort(
        (a, b) =>
            compareByKey(a, b, sort) || compareText(a.assetCode, b.assetCode),
    );
}

export function buildReportView(
    report: FixedAssetReport,
    sort: SortState,
    grouped: boolean,
): ReportView {
    if (!grouped) {
        const rows = sortRows(
            report.groups.flatMap((group) => group.rows),
            sort,
        );
        return {
            sections: rows.length
                ? [{ key: UNGROUPED_KEY, title: null, rows, subtotal: null }]
                : [],
            grandTotal: report.grandTotal,
        };
    }
    return {
        sections: report.groups.map((group) => ({
            key: group.accountId,
            title: `${group.accountCode} - ${group.accountName}`,
            rows: sortRows(group.rows, sort),
            subtotal: group.subtotal,
        })),
        grandTotal: report.grandTotal,
    };
}
