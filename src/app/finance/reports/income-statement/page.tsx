'use client';

import { useState, useEffect, useCallback } from 'react';
import { getIncomeStatement } from '@/actions/finance/accounting';
import {
    Card,
    CardHeader,
    CardTitle,
    CardContent,
    CardDescription,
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
import {
    startOfMonth,
    endOfMonth,
    addMonths,
    subMonths,
    format,
} from 'date-fns';
import { id } from 'date-fns/locale';
import {
    ChevronLeft,
    ChevronRight,
    RotateCw,
    Download,
    Info,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { InventoryAdjustmentDetailsDialog } from '@/components/finance/reports/InventoryAdjustmentDetailsDialog';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { reportLabels } from '@/lib/labels';
import Link from 'next/link';
import { getWibDayBounds, toBusinessDateString } from '@/lib/utils/timezone';
import {
    downloadCsv,
    rupiahForCsv,
    reportFilename,
} from '@/lib/utils/csv-export';

/** Same WIB month as this statement, in the date-filter URL format. */
function productMarginHref(start: Date, end: Date): string {
    const params = new URLSearchParams({
        startDate: getWibDayBounds(
            toBusinessDateString(start),
        ).startOfDay.toISOString(),
        endDate: getWibDayBounds(
            toBusinessDateString(end),
        ).endOfDay.toISOString(),
    });
    return `/finance/reports/product-margin?${params.toString()}`;
}

interface IncomeStatementItem {
    id: string;
    code: string;
    name: string;
    type: string;
    netBalance: number;
}

interface IncomeStatementData {
    revenue: IncomeStatementItem[];
    cogs: IncomeStatementItem[];
    opex: IncomeStatementItem[];
    other: IncomeStatementItem[];
    totalRevenue: number;
    totalManufacturingCosts: number;
    inventoryChange: number;
    totalCOGS: number; // Adjusted
    grossProfit: number;
    totalOpEx: number;
    operatingIncome: number;
    totalOther: number;
    netIncome: number;
}

function AdjustmentInfoPopover({
    item,
    onViewDetails,
}: {
    item: IncomeStatementItem;
    onViewDetails: () => void;
}) {
    const [open, setOpen] = useState(false);
    const explanation =
        item.type === 'EXPENSE'
            ? 'Stok yang dicatat lebih kecil daripada stok sistem, umumnya dari hasil opname. Selisih ini mengurangi nilai persediaan dan laba.'
            : 'Stok yang dicatat lebih besar daripada stok sistem, umumnya dari hasil opname. Selisih ini menambah nilai persediaan dan laba, bukan pendapatan penjualan.';

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 text-muted-foreground hover:text-foreground"
                    aria-label={`Info ${item.name}`}
                >
                    <Info className="h-4 w-4" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 space-y-3">
                <div className="space-y-1">
                    <p className="font-semibold">{item.name}</p>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                        {explanation}
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                        setOpen(false);
                        onViewDetails();
                    }}
                >
                    Lihat rincian
                </Button>
            </PopoverContent>
        </Popover>
    );
}

export default function IncomeStatementPage() {
    const [data, setData] = useState<IncomeStatementData | null>(null);
    const [loading, setLoading] = useState(true);
    const [date, setDate] = useState<Date>(new Date());
    const [hideZero, setHideZero] = useState(true);
    const [selectedAdjustment, setSelectedAdjustment] =
        useState<IncomeStatementItem | null>(null);

    const fetchData = useCallback(async () => {
        setLoading(true);
        try {
            const startDate = startOfMonth(date);
            const endDate = endOfMonth(date);

            const result = await getIncomeStatement(startDate, endDate);
            if (result && 'success' in result && result.success) {
                setData(result.data as unknown as IncomeStatementData);
            } else {
                console.error(
                    'Failed to load income statement:',
                    result && 'error' in result
                        ? result.error
                        : 'Unknown error',
                );
                setData(null);
            }
        } catch (error) {
            console.error('Failed to load income statement', error);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [date]);

    const handlePrevMonth = () => setDate((prev) => subMonths(prev, 1));
    const handleNextMonth = () => setDate((prev) => addMonths(prev, 1));
    const handleCurrentMonth = () => setDate(new Date());

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const periodStart = startOfMonth(date);
    const periodEnd = endOfMonth(date);

    const isInventoryAdjustment = (item: IncomeStatementItem) =>
        ['7-103', '81100', '8-203', '91100'].includes(item.code);

    const handleDownload = () => {
        if (!data) return;
        const headers = ['Keterangan', 'Kode', 'Jumlah (IDR)'];
        const rows: (string | number)[][] = [];

        // Revenue
        rows.push(['I. PENDAPATAN (REVENUE)', '', '']);
        for (const item of data.revenue.filter(
            (i) => !hideZero || Math.abs(i.netBalance) > 0.01,
        )) {
            rows.push([item.name, item.code, rupiahForCsv(item.netBalance)]);
        }
        rows.push(['Total Pendapatan', '', rupiahForCsv(data.totalRevenue)]);

        // COGS
        rows.push(['', '', '']);
        rows.push(['', 'II. HARGA POKOK PENJUALAN (COGS)', '']);
        for (const item of data.cogs.filter(
            (i) => !hideZero || Math.abs(i.netBalance) > 0.01,
        )) {
            rows.push([item.name, item.code, rupiahForCsv(item.netBalance)]);
        }
        rows.push(['Total HPP', '', rupiahForCsv(data.totalCOGS)]);
        rows.push(['', '', '']);
        rows.push([
            'LABA KOTOR (GROSS PROFIT)',
            '',
            rupiahForCsv(data.grossProfit),
        ]);

        // OpEx
        rows.push(['', '', '']);
        rows.push(['', 'III. BEBAN OPERASIONAL', '']);
        for (const item of data.opex.filter(
            (i) => !hideZero || Math.abs(i.netBalance) > 0.01,
        )) {
            rows.push([item.name, item.code, rupiahForCsv(item.netBalance)]);
        }
        rows.push([
            'Total Beban Operasional',
            '',
            rupiahForCsv(data.totalOpEx),
        ]);
        rows.push(['', '', '']);
        rows.push([
            'LABA OPERASIONAL (EBIT)',
            '',
            rupiahForCsv(data.operatingIncome),
        ]);

        // Other
        rows.push(['', '', '']);
        rows.push(['IV. PENDAPATAN/BEBAN LAINNYA', '', '']);
        for (const item of data.other.filter(
            (i) => !hideZero || Math.abs(i.netBalance) > 0.01,
        )) {
            const isExpense = item.type === 'EXPENSE';
            rows.push([
                item.name,
                item.code,
                rupiahForCsv(
                    isExpense ? -Math.abs(item.netBalance) : item.netBalance,
                ),
            ]);
        }
        rows.push(['', '', '']);
        rows.push([
            'LABA BERSIH (NET INCOME)',
            '',
            rupiahForCsv(data.netIncome),
        ]);

        const dateStr = format(date, 'yyyy-MM');
        downloadCsv(reportFilename('Laba_Rugi', dateStr), headers, rows);
    };

    return (
        <div className="min-w-0 max-w-full space-y-6">
            <div className="flex min-w-0 flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">
                        Laporan Laba Rugi
                    </h1>
                    <p className="text-muted-foreground">
                        Analisis profitabilitas bertahap untuk periode yang
                        dipilih.
                    </p>
                </div>
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                    <div className="flex min-w-0 max-w-full items-center rounded-md border bg-background">
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handlePrevMonth}
                            aria-label="Periode sebelumnya"
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <div className="min-w-0 flex-1 px-2 text-center font-medium sm:w-40 sm:flex-none">
                            {format(date, 'MMMM yyyy', { locale: id })}
                        </div>
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handleNextMonth}
                            aria-label="Periode berikutnya"
                        >
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                    </div>
                    <Button variant="outline" onClick={handleCurrentMonth}>
                        Bulan Ini
                    </Button>
                    <Button
                        variant="outline"
                        size="icon"
                        onClick={fetchData}
                        aria-label="Muat ulang laporan"
                    >
                        <RotateCw className="h-4 w-4" />
                    </Button>
                    <Button
                        variant="outline"
                        size="icon"
                        onClick={handleDownload}
                        disabled={!data}
                        aria-label="Unduh laporan"
                    >
                        <Download className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            <div className="flex max-w-full items-center space-x-2 rounded-lg border bg-muted/20 p-3 sm:w-fit">
                <Switch
                    id="hide-zero"
                    checked={hideZero}
                    onCheckedChange={setHideZero}
                />
                <Label
                    htmlFor="hide-zero"
                    className="cursor-pointer font-medium"
                >
                    {reportLabels.hideZero}
                </Label>
            </div>

            {/* Summary Cards - like COA Ledger */}
            <div className="grid gap-4 md:grid-cols-4">
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            Total Pendapatan
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {data ? formatRupiah(data.totalRevenue) : '-'}
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            Laba Kotor
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {data ? formatRupiah(data.grossProfit) : '-'}
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            Laba Operasional
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {data ? formatRupiah(data.operatingIncome) : '-'}
                        </div>
                    </CardContent>
                </Card>
                <Card className="bg-muted/50">
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            Laba Bersih
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-primary">
                            {data ? formatRupiah(data.netIncome) : '-'}
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Main Report Table */}
            <Card>
                <CardHeader>
                    <CardTitle>
                        {reportLabels.statementOfProfitOrLoss}
                    </CardTitle>
                    <CardDescription>
                        {reportLabels.multiStepManufacturing}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div
                        role="region"
                        aria-label="Tabel laporan laba rugi; geser horizontal untuk melihat nilai penuh"
                        tabIndex={0}
                        className="max-w-full overflow-x-auto rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                        <div className="min-w-[640px]">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-[50%]">
                                        Keterangan Akun
                                    </TableHead>
                                    <TableHead className="w-[15%]">
                                        Kode
                                    </TableHead>
                                    <TableHead className="text-right w-[35%]">
                                        Jumlah (IDR)
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    <TableRow>
                                        <TableCell
                                            colSpan={3}
                                            className="h-48 text-center"
                                        >
                                            <div className="flex flex-col items-center justify-center space-y-2">
                                                <RotateCw className="h-8 w-8 animate-spin text-muted-foreground" />
                                                <span className="text-sm text-muted-foreground">
                                                    Memuat data...
                                                </span>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ) : !data ? (
                                    <TableRow>
                                        <TableCell
                                            colSpan={3}
                                            className="h-24 text-center text-muted-foreground"
                                        >
                                            Tidak ada data untuk periode ini
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    <>
                                        {/* 1. REVENUE SECTION */}
                                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                                            <TableCell
                                                colSpan={3}
                                                className="font-semibold"
                                            >
                                                I. PENDAPATAN (REVENUE)
                                            </TableCell>
                                        </TableRow>
                                        {data.revenue
                                            .filter(
                                                (item) =>
                                                    !hideZero ||
                                                    Math.abs(item.netBalance) >
                                                        0.01,
                                            )
                                            .map((item) => (
                                                <TableRow key={item.id}>
                                                    <TableCell className="pl-8">
                                                        {item.name}
                                                    </TableCell>
                                                    <TableCell className="font-mono text-sm text-muted-foreground">
                                                        {item.code}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono">
                                                        {formatRupiah(
                                                            item.netBalance,
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        <TableRow className="font-semibold border-t">
                                            <TableCell colSpan={2}>
                                                Total Pendapatan
                                            </TableCell>
                                            <TableCell className="text-right font-mono">
                                                {formatRupiah(
                                                    data.totalRevenue,
                                                )}
                                            </TableCell>
                                        </TableRow>

                                        {/* 2. COGS SECTION (Simplified) */}
                                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                                            <TableCell
                                                colSpan={3}
                                                className="font-semibold"
                                            >
                                                II. HARGA POKOK PENJUALAN (COGS)
                                            </TableCell>
                                        </TableRow>

                                        {/* Individual COGS accounts (category-backed) */}
                                        {data.cogs
                                            .filter(
                                                (item) =>
                                                    !hideZero ||
                                                    Math.abs(item.netBalance) >
                                                        0.01,
                                            )
                                            .map((item) => (
                                                <TableRow key={item.id}>
                                                    <TableCell className="pl-8">
                                                        {item.name}
                                                    </TableCell>
                                                    <TableCell className="font-mono text-sm text-muted-foreground">
                                                        {item.code}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono">
                                                        {formatRupiah(
                                                            item.netBalance,
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            ))}

                                        <TableRow className="font-semibold border-t">
                                            <TableCell colSpan={2}>
                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                    <span>Total HPP</span>
                                                    <Link
                                                        href={productMarginHref(
                                                            periodStart,
                                                            periodEnd,
                                                        )}
                                                        className="text-xs font-normal text-primary underline-offset-4 hover:underline"
                                                    >
                                                        Rincian per produk
                                                    </Link>
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right font-mono">
                                                ({formatRupiah(data.totalCOGS)})
                                            </TableCell>
                                        </TableRow>

                                        {/* Gross Profit */}
                                        <TableRow className="bg-muted/50 font-bold border-y-2">
                                            <TableCell colSpan={2}>
                                                LABA KOTOR (GROSS PROFIT)
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-lg">
                                                {formatRupiah(data.grossProfit)}
                                            </TableCell>
                                        </TableRow>

                                        {/* 3. OPERATING EXPENSES SECTION (Simplified) */}
                                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                                            <TableCell
                                                colSpan={3}
                                                className="font-semibold"
                                            >
                                                III. BEBAN OPERASIONAL
                                            </TableCell>
                                        </TableRow>

                                        {/* Individual OpEx accounts (category-backed) */}
                                        {data.opex
                                            .filter(
                                                (item) =>
                                                    !hideZero ||
                                                    Math.abs(item.netBalance) >
                                                        0.01,
                                            )
                                            .map((item) => (
                                                <TableRow key={item.id}>
                                                    <TableCell className="pl-8">
                                                        {item.name}
                                                    </TableCell>
                                                    <TableCell className="font-mono text-sm text-muted-foreground">
                                                        {item.code}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono">
                                                        (
                                                        {formatRupiah(
                                                            item.netBalance,
                                                        )}
                                                        )
                                                    </TableCell>
                                                </TableRow>
                                            ))}

                                        <TableRow className="font-semibold border-t">
                                            <TableCell colSpan={2}>
                                                Total Beban Operasional
                                            </TableCell>
                                            <TableCell className="text-right font-mono">
                                                ({formatRupiah(data.totalOpEx)})
                                            </TableCell>
                                        </TableRow>

                                        {/* Operating Income */}
                                        <TableRow className="bg-muted/50 font-bold border-y-2">
                                            <TableCell colSpan={2}>
                                                LABA OPERASIONAL (EBIT)
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-lg">
                                                {formatRupiah(
                                                    data.operatingIncome,
                                                )}
                                            </TableCell>
                                        </TableRow>

                                        {/* 4. OTHER INCOME/EXPENSES */}
                                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                                            <TableCell
                                                colSpan={3}
                                                className="font-semibold"
                                            >
                                                IV. PENDAPATAN/BEBAN LAINNYA
                                            </TableCell>
                                        </TableRow>
                                        {data.other
                                            .filter(
                                                (item) =>
                                                    !hideZero ||
                                                    Math.abs(item.netBalance) >
                                                        0.01,
                                            )
                                            .map((item) => {
                                                // Expense-type other accounts reduce income
                                                const isExpense =
                                                    item.type === 'EXPENSE';
                                                const isAdjustment =
                                                    isInventoryAdjustment(item);
                                                return (
                                                    <TableRow key={item.id}>
                                                        <TableCell className="pl-8">
                                                            <div className="flex items-center gap-1">
                                                                <span>
                                                                    {item.name}
                                                                </span>
                                                                {isAdjustment && (
                                                                    <AdjustmentInfoPopover
                                                                        item={
                                                                            item
                                                                        }
                                                                        onViewDetails={() =>
                                                                            setSelectedAdjustment(
                                                                                item,
                                                                            )
                                                                        }
                                                                    />
                                                                )}
                                                            </div>
                                                        </TableCell>
                                                        <TableCell className="font-mono text-sm text-muted-foreground">
                                                            {item.code}
                                                        </TableCell>
                                                        <TableCell
                                                            className={`text-right font-mono ${isExpense ? 'text-red-500' : ''}`}
                                                        >
                                                            {isAdjustment ? (
                                                                <button
                                                                    type="button"
                                                                    className="min-h-11 rounded-md px-2 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                                                                    onClick={() =>
                                                                        setSelectedAdjustment(
                                                                            item,
                                                                        )
                                                                    }
                                                                    aria-label={`Lihat rincian ${item.name}`}
                                                                >
                                                                    {isExpense
                                                                        ? `(${formatRupiah(Math.abs(item.netBalance))})`
                                                                        : formatRupiah(
                                                                              item.netBalance,
                                                                          )}
                                                                </button>
                                                            ) : isExpense ? (
                                                                `(${formatRupiah(Math.abs(item.netBalance))})`
                                                            ) : (
                                                                formatRupiah(
                                                                    item.netBalance,
                                                                )
                                                            )}
                                                        </TableCell>
                                                    </TableRow>
                                                );
                                            })}

                                        {/* Net Income */}
                                        <TableRow className="bg-primary/10 hover:bg-primary/10 font-bold border-t-2">
                                            <TableCell
                                                colSpan={2}
                                                className="text-lg"
                                            >
                                                LABA BERSIH (NET INCOME)
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-xl text-primary">
                                                {formatRupiah(data.netIncome)}
                                            </TableCell>
                                        </TableRow>
                                    </>
                                )}
                            </TableBody>
                        </Table>
                        </div>
                    </div>
                </CardContent>
            </Card>

            <InventoryAdjustmentDetailsDialog
                account={selectedAdjustment}
                startDate={periodStart}
                endDate={periodEnd}
                open={selectedAdjustment !== null}
                onOpenChange={(open) => {
                    if (!open) setSelectedAdjustment(null);
                }}
            />

            {/* Margin Analysis Cards */}
            <div className="grid gap-4 md:grid-cols-3">
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            {reportLabels.grossMargin}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {data && data.totalRevenue > 0
                                ? (
                                      (data.grossProfit / data.totalRevenue) *
                                      100
                                  ).toFixed(1)
                                : '0'}
                            %
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                            Efisiensi produksi
                        </p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            {reportLabels.operatingMargin}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">
                            {data && data.totalRevenue > 0
                                ? (
                                      (data.operatingIncome /
                                          data.totalRevenue) *
                                      100
                                  ).toFixed(1)
                                : '0'}
                            %
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                            Efisiensi operasional
                        </p>
                    </CardContent>
                </Card>
                <Card className="bg-muted/50">
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium">
                            {reportLabels.netProfitMargin}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-primary">
                            {data && data.totalRevenue > 0
                                ? (
                                      (data.netIncome / data.totalRevenue) *
                                      100
                                  ).toFixed(1)
                                : '0'}
                            %
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                            Profitabilitas akhir
                        </p>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
