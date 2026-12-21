'use client';

import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { formatRupiah } from '@/lib/utils/utils';
import { formatWibDate } from '@/lib/utils/timezone';
import type {
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';
import { COLUMN_COUNT, FixedAssetTableHeader } from './FixedAssetTableHeader';
import type {
    ReportSection,
    ReportView,
    SortState,
} from './fixed-asset-report-view';

const NUMERIC = 'text-right tabular-nums whitespace-nowrap';

function AssetRow({ row, no }: { row: FixedAssetReportRow; no: number }) {
    return (
        <TableRow>
            <TableCell>{no}</TableCell>
            <TableCell className="font-mono whitespace-nowrap">
                {row.assetCode}
            </TableCell>
            <TableCell>{row.name}</TableCell>
            <TableCell>{row.category}</TableCell>
            <TableCell>{row.locationName ?? '-'}</TableCell>
            <TableCell className="whitespace-nowrap">
                {formatWibDate(row.purchaseDate)}
            </TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(row.purchaseValue)}
            </TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(row.scrapValue)}
            </TableCell>
            <TableCell className={NUMERIC}>{row.usefulLifeMonths}</TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(row.monthlyDepreciation)}
            </TableCell>
            <TableCell className={NUMERIC}>{row.monthsUsed}</TableCell>
            <TableCell className={NUMERIC}>{row.remainingMonths}</TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(row.accumulatedDepreciation)}
            </TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(row.bookValue)}
            </TableCell>
            <TableCell className="whitespace-nowrap">
                {row.statusLabel}
            </TableCell>
            <TableCell>{row.source || '-'}</TableCell>
        </TableRow>
    );
}

function TotalsRow({
    label,
    totals,
    className,
}: {
    label: string;
    totals: FixedAssetTotals;
    className: string;
}) {
    return (
        <TableRow className={className}>
            <TableCell colSpan={6}>{label}</TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(totals.purchaseValue)}
            </TableCell>
            <TableCell colSpan={2} />
            <TableCell className={NUMERIC}>
                {formatRupiah(totals.monthlyDepreciation)}
            </TableCell>
            <TableCell colSpan={2} />
            <TableCell className={NUMERIC}>
                {formatRupiah(totals.accumulatedDepreciation)}
            </TableCell>
            <TableCell className={NUMERIC}>
                {formatRupiah(totals.bookValue)}
            </TableCell>
            <TableCell colSpan={2} />
        </TableRow>
    );
}

function SectionRows({
    section,
    startNo,
}: {
    section: ReportSection;
    startNo: number;
}) {
    return (
        <>
            {section.title && (
                <TableRow className="bg-muted/30">
                    <TableCell colSpan={COLUMN_COUNT} className="font-semibold">
                        {section.title}
                    </TableCell>
                </TableRow>
            )}
            {section.rows.map((row, index) => (
                <AssetRow key={row.id} row={row} no={startNo + index} />
            ))}
            {section.subtotal && (
                <TotalsRow
                    label={`Subtotal ${section.title}`}
                    totals={section.subtotal}
                    className="font-medium border-t"
                />
            )}
        </>
    );
}

interface FixedAssetTableProps {
    view: ReportView;
    sort: SortState;
    onSortChange: (sort: SortState) => void;
}

export function FixedAssetTable({
    view,
    sort,
    onSortChange,
}: FixedAssetTableProps) {
    let nextNo = 1;
    return (
        <div className="space-y-2">
            <div className="rounded-md border overflow-x-auto">
                <Table>
                    <FixedAssetTableHeader
                        sort={sort}
                        onSortChange={onSortChange}
                    />
                    <TableBody>
                        {view.sections.length === 0 ? (
                            <TableRow>
                                <TableCell
                                    colSpan={COLUMN_COUNT}
                                    className="h-24 text-center"
                                >
                                    Tidak ada aset tetap pada posisi dan filter
                                    ini.
                                </TableCell>
                            </TableRow>
                        ) : (
                            <>
                                {view.sections.map((section) => {
                                    const startNo = nextNo;
                                    nextNo += section.rows.length;
                                    return (
                                        <SectionRows
                                            key={section.key}
                                            section={section}
                                            startNo={startNo}
                                        />
                                    );
                                })}
                                <TotalsRow
                                    label="TOTAL"
                                    totals={view.grandTotal}
                                    className="bg-muted/50 font-bold border-t-2"
                                />
                            </>
                        )}
                    </TableBody>
                </Table>
            </div>
            <p className="text-xs text-muted-foreground">
                Akumulasi menurut jadwal garis lurus (mulai bulan perolehan).
            </p>
        </div>
    );
}
