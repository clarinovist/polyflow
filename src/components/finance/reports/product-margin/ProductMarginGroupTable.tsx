'use client';

import {
    Table,
    TableBody,
    TableCell,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { cn, formatRupiah } from '@/lib/utils/utils';
import { formatMarginPercent } from '@/lib/finance/product-margin-format';
import type { ProductMarginGroupRow } from '@/lib/finance/product-margin';
import { useColumnSort } from './use-column-sort';

const NUM = 'text-right font-mono tabular-nums';

export function ProductMarginGroupTable({
    groups,
}: {
    groups: ProductMarginGroupRow[];
}) {
    const { sorted, directionOf, toggle } = useColumnSort(groups, 'margin');
    return (
        <div className="overflow-x-auto rounded-md border">
            <Table>
                <TableHeader>
                    <TableRow>
                        <SortableTableHead
                            sortable
                            direction={directionOf('productName')}
                            onSort={() => toggle('productName')}
                        >
                            Produk
                        </SortableTableHead>
                        <SortableTableHead
                            sortable
                            direction={directionOf('variantCount')}
                            onSort={() => toggle('variantCount')}
                            className="text-right"
                        >
                            Varian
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
                        sorted.map((group) => (
                            <TableRow key={group.productId}>
                                <TableCell className="font-medium">
                                    {group.productName}
                                </TableCell>
                                <TableCell className={NUM}>
                                    {group.variantCount}
                                </TableCell>
                                <TableCell className={NUM}>
                                    {formatRupiah(group.revenue)}
                                </TableCell>
                                <TableCell className={NUM}>
                                    {formatRupiah(group.cogs)}
                                </TableCell>
                                <TableCell
                                    className={cn(
                                        NUM,
                                        group.margin < 0 && 'text-destructive',
                                    )}
                                >
                                    {formatRupiah(group.margin)}
                                </TableCell>
                                <TableCell className={NUM}>
                                    {formatMarginPercent(group.marginPercent)}
                                </TableCell>
                            </TableRow>
                        ))
                    )}
                </TableBody>
            </Table>
        </div>
    );
}
