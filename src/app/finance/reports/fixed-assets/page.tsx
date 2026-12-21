'use client';

import { useEffect, useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { getFixedAssetReport } from '@/actions/finance/fixed-asset-report';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FixedAssetFilters } from '@/components/finance/reports/fixed-assets/FixedAssetFilters';
import { FixedAssetTable } from '@/components/finance/reports/fixed-assets/FixedAssetTable';
import { FixedAssetReconciliation } from '@/components/finance/reports/fixed-assets/FixedAssetReconciliation';
import {
    DEFAULT_SORT,
    buildReportView,
    type SortState,
} from '@/components/finance/reports/fixed-assets/fixed-asset-report-view';
import {
    FIXED_ASSET_CSV_HEADERS,
    buildFixedAssetCsvRows,
} from '@/components/finance/reports/fixed-assets/fixed-asset-report-csv';
import { downloadCsv, reportFilename } from '@/lib/utils/csv-export';
import { toBusinessDateString } from '@/lib/utils/timezone';
import {
    FILTER_ALL,
    type FixedAssetReport,
    type FixedAssetReportFilters,
} from '@/services/finance/fixed-asset-report-builder';

const EMPTY_OPTIONS = { locations: [], accounts: [] };

function initialFilters(): FixedAssetReportFilters {
    return {
        asOf: toBusinessDateString(new Date()),
        status: 'ALL',
        locationId: FILTER_ALL,
        accountId: FILTER_ALL,
    };
}

export default function FixedAssetReportPage() {
    const [filters, setFilters] =
        useState<FixedAssetReportFilters>(initialFilters);
    const [report, setReport] = useState<FixedAssetReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
    const [isGrouped, setIsGrouped] = useState(true);

    useEffect(() => {
        let isCurrent = true;
        setLoading(true);
        getFixedAssetReport(filters)
            .then((result) => {
                if (!isCurrent) return;
                if (result.success) {
                    setReport(result.data);
                    setError(null);
                } else {
                    setError(result.error);
                }
            })
            .catch((caught) => {
                console.error('Failed to load fixed asset report', caught);
                if (isCurrent) setError('Gagal memuat laporan. Coba lagi.');
            })
            .finally(() => {
                if (isCurrent) setLoading(false);
            });
        return () => {
            isCurrent = false;
        };
    }, [filters]);

    const options = useMemo(
        () => report?.filterOptions ?? EMPTY_OPTIONS,
        [report],
    );

    const view = useMemo(
        () => (report ? buildReportView(report, sort, isGrouped) : null),
        [report, sort, isGrouped],
    );

    const handleDownload = () => {
        if (!report || !view || report.rowCount === 0) return;
        downloadCsv(
            reportFilename('Daftar_Aset_Tetap', report.asOf),
            FIXED_ASSET_CSV_HEADERS,
            buildFixedAssetCsvRows(view),
        );
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">
                        Daftar Aset Tetap
                    </h1>
                    <p className="text-muted-foreground">
                        Kartu aset per akun aset pada tanggal posisi, lengkap
                        dengan akumulasi penyusutan dan nilai buku.
                    </p>
                </div>
                <div className="flex gap-2 print:hidden">
                    <Button
                        variant="outline"
                        onClick={handleDownload}
                        disabled={!report || report.rowCount === 0}
                    >
                        <Download className="mr-2 h-4 w-4" />
                        Unduh CSV
                    </Button>
                    <Button variant="outline" onClick={() => window.print()}>
                        <Printer className="mr-2 h-4 w-4" />
                        Cetak
                    </Button>
                </div>
            </div>

            <FixedAssetFilters
                filters={filters}
                options={options}
                onChange={setFilters}
            />

            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}

            <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                    <CardTitle>Daftar Aset Tetap</CardTitle>
                    <div className="flex items-center gap-2 print:hidden">
                        <Switch
                            id="group-by-account"
                            checked={isGrouped}
                            onCheckedChange={setIsGrouped}
                        />
                        <Label htmlFor="group-by-account">
                            Kelompokkan per akun
                        </Label>
                    </div>
                </CardHeader>
                <CardContent>
                    {loading && !report ? (
                        <p className="py-8 text-center text-sm">Memuat...</p>
                    ) : view ? (
                        <FixedAssetTable
                            view={view}
                            sort={sort}
                            onSortChange={setSort}
                        />
                    ) : null}
                </CardContent>
            </Card>

            {report && <FixedAssetReconciliation report={report} />}
        </div>
    );
}
