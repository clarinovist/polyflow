import type {
    MarginAdjustmentKind,
    MarginAdjustmentRow,
    ProductMarginRow,
} from '@/lib/finance/product-margin';

export const MARGIN_ADJUSTMENT_LABELS: Record<
    MarginAdjustmentKind,
    { title: string; description: string }
> = {
    RETURN: {
        title: 'Retur penjualan',
        description:
            'Pengurangan pendapatan retur dan HPP yang kembali ke stok, digabung di satu baris.',
    },
    INVOICE_WITHOUT_DETAIL: {
        title: 'Invoice tanpa rincian barang',
        description:
            'Invoice historis tanpa snapshot rincian, jadi pendapatannya tidak bisa dibagi per produk.',
    },
    OTHER_REVENUE: {
        title: 'Penyesuaian pendapatan lain',
        description:
            'Jurnal manual, reklas, potongan, atau koreksi harga di akun pendapatan usaha.',
    },
    PERIOD_COST: {
        title: 'Biaya HPP periode (tidak per produk)',
        description:
            'Akun HPP yang tidak terhubung ke pengiriman barang, seperti tenaga kerja, listrik, dan maintenance.',
    },
};

export function formatMarginPercent(value: number | null): string {
    if (value === null) return '-';
    return `${value.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

const round = (value: number) => Math.round(value).toString();
const percentCell = (value: number | null) =>
    value === null ? '' : value.toFixed(1);

export const PRODUCT_MARGIN_CSV_HEADERS = [
    'Baris',
    'Produk',
    'Varian',
    'SKU',
    'Qty',
    'Satuan',
    'Pendapatan',
    'HPP',
    'Margin',
    'Margin %',
];

/** One CSV with product rows followed by the non-product rows, so totals tie out. */
export function productMarginCsvRows(
    rows: ProductMarginRow[],
    adjustments: MarginAdjustmentRow[],
): (string | number)[][] {
    const productRows = rows.map((row) => [
        'Produk',
        row.productName,
        row.variantName,
        row.skuCode ?? '',
        row.quantity,
        row.unit ?? '',
        round(row.revenue),
        round(row.cogs),
        round(row.margin),
        percentCell(row.marginPercent),
    ]);
    const adjustmentRows = adjustments.map((row) => [
        'Di luar produk',
        MARGIN_ADJUSTMENT_LABELS[row.kind].title,
        '',
        '',
        '',
        '',
        round(row.revenue),
        round(row.cogs),
        round(row.margin),
        '',
    ]);
    return [...productRows, ...adjustmentRows];
}
