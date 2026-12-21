'use client';

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { formatRupiah } from '@/lib/utils/utils';
import type {
    FixedAssetReport,
    ReconciliationRow,
} from '@/services/finance/fixed-asset-report-builder';

const TOLERANCE = 0.01;

function ReconciliationTable({
    title,
    cardLabel,
    glLabel,
    rows,
}: {
    title: string;
    cardLabel: string;
    glLabel: string;
    rows: ReconciliationRow[];
}) {
    return (
        <div className="space-y-2">
            <h3 className="text-sm font-semibold">{title}</h3>
            <div className="rounded-md border overflow-x-auto">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Akun</TableHead>
                            <TableHead className="text-right">
                                Jumlah Kartu
                            </TableHead>
                            <TableHead className="text-right">
                                {cardLabel}
                            </TableHead>
                            <TableHead className="text-right">
                                {glLabel}
                            </TableHead>
                            <TableHead className="text-right">
                                Selisih
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.length === 0 ? (
                            <TableRow>
                                <TableCell
                                    colSpan={5}
                                    className="h-16 text-center"
                                >
                                    Tidak ada data.
                                </TableCell>
                            </TableRow>
                        ) : (
                            rows.map((row) => {
                                const isMatch =
                                    Math.abs(row.difference) <= TOLERANCE;
                                return (
                                    <TableRow key={row.accountId}>
                                        <TableCell>
                                            {row.accountCode} -{' '}
                                            {row.accountName}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {row.cardCount}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {formatRupiah(row.cardTotal)}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {formatRupiah(row.glBalance)}
                                        </TableCell>
                                        <TableCell
                                            className={`text-right tabular-nums font-medium ${isMatch ? 'text-green-600' : 'text-red-600'}`}
                                        >
                                            {isMatch
                                                ? 'Cocok'
                                                : formatRupiah(row.difference)}
                                        </TableCell>
                                    </TableRow>
                                );
                            })
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}

export function FixedAssetReconciliation({
    report,
}: {
    report: FixedAssetReport;
}) {
    return (
        <Card>
            <CardHeader>
                <CardTitle>Cocokkan dengan Buku Besar</CardTitle>
                <CardDescription>
                    Memakai seluruh kartu aset sampai tanggal posisi, apa pun
                    filter status, lokasi, dan akun di atas. Saldo Buku Besar
                    dari jurnal POSTED sampai akhir hari tanggal posisi (WIB).
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                <ReconciliationTable
                    title="Harga perolehan vs akun aset"
                    cardLabel="Harga Perolehan Kartu"
                    glLabel="Saldo Buku Besar (D-K)"
                    rows={report.reconciliation.assetAccounts}
                />
                <ReconciliationTable
                    title="Akumulasi penyusutan vs akun akumulasi"
                    cardLabel="Akumulasi Menurut Jadwal"
                    glLabel="Saldo Buku Besar (K-D)"
                    rows={report.reconciliation.accumulatedAccounts}
                />
            </CardContent>
        </Card>
    );
}
