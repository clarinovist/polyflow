'use client';

import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { formatRupiah } from '@/lib/utils/utils';
import { formatWibDate } from '@/lib/utils/timezone';
import type {
    FixedAssetReport,
    FixedAssetReportRow,
    FixedAssetTotals,
} from '@/services/finance/fixed-asset-report-builder';

const COLUMN_COUNT = 15;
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
            <TableCell />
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

function GroupRows({
    group,
    startNo,
}: {
    group: FixedAssetReport['groups'][number];
    startNo: number;
}) {
    return (
        <>
            <TableRow className="bg-muted/30">
                <TableCell colSpan={COLUMN_COUNT} className="font-semibold">
                    {group.accountCode} - {group.accountName}
                </TableCell>
            </TableRow>
            {group.rows.map((row, index) => (
                <AssetRow key={row.id} row={row} no={startNo + index} />
            ))}
            <TotalsRow
                label={`Subtotal ${group.accountName}`}
                totals={group.subtotal}
                className="font-medium border-t"
            />
        </>
    );
}

export function FixedAssetTable({ report }: { report: FixedAssetReport }) {
    let nextNo = 1;
    return (
        <div className="space-y-2">
            <div className="rounded-md border overflow-x-auto">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>No</TableHead>
                            <TableHead>Kode</TableHead>
                            <TableHead>Nama</TableHead>
                            <TableHead>Kategori</TableHead>
                            <TableHead>Lokasi</TableHead>
                            <TableHead>Tgl Perolehan</TableHead>
                            <TableHead className="text-right">
                                Harga Perolehan
                            </TableHead>
                            <TableHead className="text-right">
                                Nilai Sisa
                            </TableHead>
                            <TableHead className="text-right">
                                Umur (bln)
                            </TableHead>
                            <TableHead className="text-right">
                                Penyusutan/bln
                            </TableHead>
                            <TableHead className="text-right">
                                Bulan Terpakai
                            </TableHead>
                            <TableHead className="text-right">
                                Akumulasi Penyusutan
                            </TableHead>
                            <TableHead className="text-right">
                                Nilai Buku
                            </TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Sumber</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {report.groups.length === 0 ? (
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
                                {report.groups.map((group) => {
                                    const startNo = nextNo;
                                    nextNo += group.rows.length;
                                    return (
                                        <GroupRows
                                            key={group.accountId}
                                            group={group}
                                            startNo={startNo}
                                        />
                                    );
                                })}
                                <TotalsRow
                                    label="TOTAL"
                                    totals={report.grandTotal}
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
