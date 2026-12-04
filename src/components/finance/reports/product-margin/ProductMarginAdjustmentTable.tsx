import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { formatRupiah } from '@/lib/utils/utils';
import { MARGIN_ADJUSTMENT_LABELS } from '@/lib/finance/product-margin-format';
import type {
    MarginAdjustmentRow,
    MarginTotals,
} from '@/lib/finance/product-margin';

const NUM = 'text-right font-mono tabular-nums';

interface ProductMarginAdjustmentTableProps {
    adjustments: MarginAdjustmentRow[];
    productTotals: MarginTotals;
    totals: MarginTotals;
}

function TotalRow({
    label,
    totals,
    strong,
}: {
    label: string;
    totals: MarginTotals;
    strong?: boolean;
}) {
    return (
        <TableRow
            className={strong ? 'border-t-2 font-semibold' : 'font-medium'}
        >
            <TableCell>{label}</TableCell>
            <TableCell className={NUM}>
                {formatRupiah(totals.revenue)}
            </TableCell>
            <TableCell className={NUM}>{formatRupiah(totals.cogs)}</TableCell>
            <TableCell className={NUM}>{formatRupiah(totals.margin)}</TableCell>
        </TableRow>
    );
}

/** Bridge from margin on goods sold to the Laba Rugi gross profit. */
export function ProductMarginAdjustmentTable({
    adjustments,
    productTotals,
    totals,
}: ProductMarginAdjustmentTableProps) {
    return (
        <div className="overflow-x-auto rounded-md border">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Baris</TableHead>
                        <TableHead className="text-right">Pendapatan</TableHead>
                        <TableHead className="text-right">HPP</TableHead>
                        <TableHead className="text-right">Margin</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    <TotalRow
                        label="Margin barang terjual (semua produk)"
                        totals={productTotals}
                    />
                    {adjustments.map((row) => (
                        <TableRow key={row.kind}>
                            <TableCell>
                                <div className="font-medium">
                                    {MARGIN_ADJUSTMENT_LABELS[row.kind].title}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                    {
                                        MARGIN_ADJUSTMENT_LABELS[row.kind]
                                            .description
                                    }{' '}
                                    {row.journalCount} jurnal.
                                </div>
                                {row.accounts.length > 0 && (
                                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                                        {row.accounts.map((account) => (
                                            <li key={account.code}>
                                                {account.code} {account.name}:{' '}
                                                {formatRupiah(account.amount)}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </TableCell>
                            <TableCell className={NUM}>
                                {formatRupiah(row.revenue)}
                            </TableCell>
                            <TableCell className={NUM}>
                                {formatRupiah(row.cogs)}
                            </TableCell>
                            <TableCell className={NUM}>
                                {formatRupiah(row.margin)}
                            </TableCell>
                        </TableRow>
                    ))}
                    <TotalRow
                        label="Laba kotor (sama dengan Laba Rugi)"
                        totals={totals}
                        strong
                    />
                </TableBody>
            </Table>
        </div>
    );
}
