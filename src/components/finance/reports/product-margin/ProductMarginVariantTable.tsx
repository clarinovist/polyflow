'use client';

import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Table,
    TableBody,
    TableCell,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { formatQuantity, formatRupiah } from '@/lib/utils/utils';
import { cn } from '@/lib/utils/utils';
import { downloadCsv, reportFilename } from '@/lib/utils/csv-export';
import {
    PRODUCT_MARGIN_CSV_HEADERS,
    formatMarginPercent,
    productMarginCsvRows,
} from '@/lib/finance/product-margin-format';
import type {
    MarginAdjustmentRow,
    ProductMarginRow,
} from '@/lib/finance/product-margin';
import { useColumnSort } from './use-column-sort';

const NUM = 'text-right font-mono tabular-nums';

interface ProductMarginVariantTableProps {
    rows: ProductMarginRow[];
    adjustments: MarginAdjustmentRow[];
    fileSuffix: string;
}

export function ProductMarginVariantTable({
    rows,
    adjustments,
    fileSuffix,
}: ProductMarginVariantTableProps) {
    const [query, setQuery] = useState('');
    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return rows;
        return rows.filter((row) =>
            [row.variantName, row.productName, row.skuCode ?? ''].some((text) =>
                text.toLowerCase().includes(needle),
            ),
        );
    }, [rows, query]);
    const { sorted, directionOf, toggle } = useColumnSort(filtered, 'margin');

    const exportCsv = () =>
        downloadCsv(
            reportFilename('margin-per-produk', fileSuffix),
            PRODUCT_MARGIN_CSV_HEADERS,
            productMarginCsvRows(sorted, adjustments),
        );

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-56 flex-1">
                    <Search
                        className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
                        aria-hidden
                    />
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Cari produk, varian, atau SKU"
                        aria-label="Cari produk"
                        className="pl-8"
                    />
                </div>
                <Button variant="outline" size="sm" onClick={exportCsv}>
                    <Download className="mr-2 h-4 w-4" aria-hidden />
                    CSV
                </Button>
            </div>
            <div className="overflow-x-auto rounded-md border">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <SortableTableHead
                                sortable
                                direction={directionOf('variantName')}
                                onSort={() => toggle('variantName')}
                            >
                                Varian
                            </SortableTableHead>
                            <SortableTableHead
                                sortable
                                direction={directionOf('quantity')}
                                onSort={() => toggle('quantity')}
                                className="text-right"
                            >
                                Qty
                            </SortableTableHead>
                            <SortableTableHead
                                sortable
                                direction={directionOf('revenue')}
                                onSort={() => toggle('revenue')}
                                className="text-right"
                            >
                                Pendapatan
                            </SortableTableHead>
                            <SortableTableHead
                                sortable
                                direction={directionOf('cogs')}
                                onSort={() => toggle('cogs')}
                                className="text-right"
                            >
                                HPP
                            </SortableTableHead>
                            <SortableTableHead
                                sortable
                                direction={directionOf('margin')}
                                onSort={() => toggle('margin')}
                                className="text-right"
                            >
                                Margin
                            </SortableTableHead>
                            <SortableTableHead
                                sortable
                                direction={directionOf('marginPercent')}
                                onSort={() => toggle('marginPercent')}
                                className="text-right"
                            >
                                Margin %
                            </SortableTableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {sorted.length === 0 ? (
                            <TableRow>
                                <TableCell
                                    colSpan={6}
                                    className="py-8 text-center text-muted-foreground"
                                >
                                    Tidak ada penjualan produk di periode ini.
                                </TableCell>
                            </TableRow>
                        ) : (
                            sorted.map((row) => (
                                <TableRow key={row.productVariantId}>
                                    <TableCell>
                                        <div className="font-medium">
                                            {row.variantName}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {row.productName}
                                            {row.skuCode
                                                ? ` · ${row.skuCode}`
                                                : ''}
                                        </div>
                                    </TableCell>
                                    <TableCell className={NUM}>
                                        {formatQuantity(row.quantity)}{' '}
                                        {row.unit ?? ''}
                                    </TableCell>
                                    <TableCell className={NUM}>
                                        {formatRupiah(row.revenue)}
                                    </TableCell>
                                    <TableCell className={NUM}>
                                        {formatRupiah(row.cogs)}
                                    </TableCell>
                                    <TableCell
                                        className={cn(
                                            NUM,
                                            row.margin < 0 &&
                                                'text-destructive',
                                        )}
                                    >
                                        {formatRupiah(row.margin)}
                                    </TableCell>
                                    <TableCell className={NUM}>
                                        {formatMarginPercent(row.marginPercent)}
                                    </TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </div>
            <p className="text-xs text-muted-foreground">
                Pendapatan tiap invoice dibagi ke barangnya sesuai nilai bersih
                per baris invoice. HPP diambil dari jurnal HPP pengiriman barang
                yang sama dengan Laba Rugi.
            </p>
        </div>
    );
}
