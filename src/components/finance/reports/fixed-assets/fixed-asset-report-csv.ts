import { formatWibDate } from '@/lib/utils/timezone';
import { rupiahForCsv } from '@/lib/utils/csv-export';
import type {
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';
import type { ReportView } from './fixed-asset-report-view';

export const FIXED_ASSET_CSV_HEADERS = [
    'No',
    'Kode',
    'Nama',
    'Kategori',
    'Lokasi',
    'Tgl Perolehan',
    'Harga Perolehan',
    'Nilai Sisa',
    'Umur (bln)',
    'Penyusutan/bln',
    'Bulan Terpakai',
    'Sisa Umur (bln)',
    'Akumulasi Penyusutan',
    'Nilai Buku',
    'Status',
    'Sumber',
];

type CsvRow = (string | number)[];

function assetRow(row: FixedAssetReportRow, no: number): CsvRow {
    return [
        no,
        row.assetCode,
        row.name,
        row.category,
        row.locationName ?? '',
        formatWibDate(row.purchaseDate),
        rupiahForCsv(row.purchaseValue),
        rupiahForCsv(row.scrapValue),
        row.usefulLifeMonths,
        rupiahForCsv(row.monthlyDepreciation),
        row.monthsUsed,
        row.remainingMonths,
        rupiahForCsv(row.accumulatedDepreciation),
        rupiahForCsv(row.bookValue),
        row.statusLabel,
        row.source,
    ];
}

function totalsRow(label: string, totals: FixedAssetTotals): CsvRow {
    return [
        '',
        '',
        label,
        '',
        '',
        '',
        rupiahForCsv(totals.purchaseValue),
        '',
        '',
        rupiahForCsv(totals.monthlyDepreciation),
        '',
        '',
        rupiahForCsv(totals.accumulatedDepreciation),
        rupiahForCsv(totals.bookValue),
        '',
        '',
    ];
}

/**
 * Baris CSV sesuai urutan tampilan: kartu aset, subtotal tiap akun (hanya
 * pada tampilan berkelompok), lalu total keseluruhan.
 */
export function buildFixedAssetCsvRows(view: ReportView): CsvRow[] {
    let no = 0;
    const rows = view.sections.flatMap((section) => [
        ...section.rows.map((row) => assetRow(row, ++no)),
        ...(section.subtotal
            ? [totalsRow(`Subtotal ${section.title}`, section.subtotal)]
            : []),
    ]);
    return [...rows, totalsRow('TOTAL', view.grandTotal)];
}
