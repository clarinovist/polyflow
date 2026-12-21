import { formatWibDate } from '@/lib/utils/timezone';
import { rupiahForCsv } from '@/lib/utils/csv-export';
import type {
    FixedAssetReport,
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';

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
        rupiahForCsv(totals.accumulatedDepreciation),
        rupiahForCsv(totals.bookValue),
        '',
        '',
    ];
}

/** Baris CSV: kartu per akun aset, subtotal tiap akun, lalu total keseluruhan. */
export function buildFixedAssetCsvRows(report: FixedAssetReport): CsvRow[] {
    let no = 0;
    const rows = report.groups.flatMap((group) => [
        ...group.rows.map((row) => assetRow(row, ++no)),
        totalsRow(
            `Subtotal ${group.accountCode} ${group.accountName}`,
            group.subtotal,
        ),
    ]);
    return [...rows, totalsRow('TOTAL', report.grandTotal)];
}
