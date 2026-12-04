'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
    ChevronDown,
    ChevronRight,
    Download,
    LoaderCircle,
} from 'lucide-react';
import { getInventoryAdjustmentReconciliation } from '@/actions/finance/accounting';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { downloadCsv } from '@/lib/utils/csv-export';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { formatQuantity, formatRupiah } from '@/lib/utils/utils';
import type { InventoryAdjustmentReconciliation } from '@/services/accounting/inventory-adjustment-report-service';
import { InventoryAdjustmentRecapSummaryPanel } from './InventoryAdjustmentRecapSummary';
import { InventoryAdjustmentSourceLink } from './InventoryAdjustmentSourceLink';
import {
    formatSignedQuantity,
    formatSignedRupiah,
    signedToneClass,
} from './inventory-adjustment-format';
import {
    ALL_UNITS,
    DEFAULT_RECAP_SORT,
    INVENTORY_ADJUSTMENT_PATTERN_LABELS,
    INVENTORY_ADJUSTMENT_RECAP_CSV_HEADERS,
    type InventoryAdjustmentProductRecap,
    type InventoryAdjustmentRecapFilter,
    type InventoryAdjustmentRecapSort,
    type InventoryAdjustmentRecapSortColumn,
    buildInventoryAdjustmentRecap,
    filterInventoryAdjustmentRecap,
    formatOffsetPercent,
    inventoryAdjustmentRecapCsvFilename,
    inventoryAdjustmentRecapCsvRows,
    listInventoryAdjustmentUnits,
    nextInventoryAdjustmentRecapSort,
    sortInventoryAdjustmentRecap,
    summarizeInventoryAdjustmentRecap,
    summarizeInventoryAdjustmentRecapByUnit,
} from './inventory-adjustment-recap';

const COLUMN_COUNT = 11;

const FILTERS: ReadonlyArray<{
    value: InventoryAdjustmentRecapFilter;
    label: string;
}> = [
    { value: 'ALL', label: 'Semua' },
    { value: 'MIXED', label: 'Naik-turun' },
    { value: 'VALUE_MISMATCH', label: 'Nilai ≠ qty' },
    { value: 'NET_LOSS', label: 'Kurang bersih' },
    { value: 'NET_GAIN', label: 'Lebih bersih' },
];

const VALUE_MISMATCH_HINT =
    'Arah atau keseimbangan qty berbeda dengan nilai rupiah: selisih lebih dan kurang dinilai dengan unit cost yang berbeda.';

interface InventoryAdjustmentProductRecapProps {
    startDate: Date;
    endDate: Date;
}

function PatternBadges({ row }: { row: InventoryAdjustmentProductRecap }) {
    const tone =
        row.pattern === 'MIXED'
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : row.pattern === 'GAIN_ONLY'
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-red-700 dark:text-red-300';
    return (
        <div className="flex flex-wrap gap-1">
            <Badge variant="outline" className={tone}>
                {INVENTORY_ADJUSTMENT_PATTERN_LABELS[row.pattern]}
            </Badge>
            {row.isValueMismatch && (
                <Badge
                    variant="outline"
                    className="border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
                    title={VALUE_MISMATCH_HINT}
                >
                    Nilai ≠ qty
                </Badge>
            )}
            {row.isCrossLocation && (
                <Badge
                    variant="outline"
                    title={`Lebih di: ${row.gainLocations.join(', ')} · Kurang di: ${row.lossLocations.join(', ')}`}
                >
                    Beda lokasi
                </Badge>
            )}
        </div>
    );
}

function RecapEventsRow({ row }: { row: InventoryAdjustmentProductRecap }) {
    return (
        <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableCell colSpan={COLUMN_COUNT} className="px-4 py-3">
                <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                        <tr>
                            <th className="py-1 text-left font-medium">
                                Tanggal
                            </th>
                            <th className="py-1 text-left font-medium">
                                Lokasi
                            </th>
                            <th className="py-1 text-right font-medium">Qty</th>
                            <th className="py-1 text-right font-medium">
                                Unit cost
                            </th>
                            <th className="py-1 text-right font-medium">
                                Nominal
                            </th>
                            <th className="py-1 pl-4 text-left font-medium">
                                Sumber
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {row.events.map((event) => {
                            const sign = event.direction === 'LOSS' ? -1 : 1;
                            return (
                                <tr key={event.journalId}>
                                    <td className="py-1">
                                        {event.effectiveDate}
                                    </td>
                                    <td className="py-1">
                                        {event.locationName}
                                    </td>
                                    <td
                                        className={`py-1 text-right font-mono ${signedToneClass(sign)}`}
                                    >
                                        {formatSignedQuantity(
                                            sign * event.quantity,
                                            event.unit,
                                        )}
                                    </td>
                                    <td className="py-1 text-right font-mono">
                                        {event.unitCost == null
                                            ? '—'
                                            : formatRupiah(event.unitCost)}
                                    </td>
                                    <td
                                        className={`py-1 text-right font-mono ${signedToneClass(sign)}`}
                                    >
                                        {formatSignedRupiah(
                                            sign * event.amount,
                                        )}
                                    </td>
                                    <td className="py-1 pl-4">
                                        <InventoryAdjustmentSourceLink
                                            event={event}
                                        />
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </TableCell>
        </TableRow>
    );
}

function RecapRow({
    row,
    expanded,
    onToggle,
}: {
    row: InventoryAdjustmentProductRecap;
    expanded: boolean;
    onToggle: () => void;
}) {
    return (
        <TableRow>
            <TableCell className="w-8 px-2">
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    aria-expanded={expanded}
                    aria-label={`Kejadian ${row.productName} ${row.variantName}`}
                    onClick={onToggle}
                >
                    {expanded ? (
                        <ChevronDown className="h-4 w-4" />
                    ) : (
                        <ChevronRight className="h-4 w-4" />
                    )}
                </Button>
            </TableCell>
            <TableCell className="min-w-48 whitespace-normal">
                <span className="font-medium">{row.productName}</span>
                {row.variantName !== row.productName && (
                    <span className="block text-xs text-muted-foreground">
                        {row.variantName}
                    </span>
                )}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono text-emerald-600">
                {row.qtyGain
                    ? `+${formatQuantity(row.qtyGain)} ${row.unit}`
                    : '—'}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono text-red-600">
                {row.qtyLoss
                    ? `−${formatQuantity(row.qtyLoss)} ${row.unit}`
                    : '—'}
            </TableCell>
            <TableCell
                className={`whitespace-nowrap text-right font-mono ${signedToneClass(row.qtyNet)}`}
            >
                {formatSignedQuantity(row.qtyNet, row.unit)}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono">
                {row.pattern === 'MIXED'
                    ? formatOffsetPercent(row.qtyOffsetRatio)
                    : '—'}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono">
                {row.amountGain ? formatRupiah(row.amountGain) : '—'}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono">
                {row.amountLoss ? formatRupiah(row.amountLoss) : '—'}
            </TableCell>
            <TableCell
                className={`whitespace-nowrap text-right font-mono font-semibold ${signedToneClass(row.amountNet)}`}
            >
                {formatSignedRupiah(row.amountNet)}
            </TableCell>
            <TableCell className="text-right font-mono">
                {row.eventCount}
            </TableCell>
            <TableCell>
                <PatternBadges row={row} />
            </TableCell>
        </TableRow>
    );
}

function useReconciliation(startDate: Date, endDate: Date) {
    const [data, setData] = useState<InventoryAdjustmentReconciliation | null>(
        null,
    );
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);
        void getInventoryAdjustmentReconciliation(startDate, endDate)
            .then((result) => {
                if (!active) return;
                if (result.success) {
                    setData(
                        result.data as unknown as InventoryAdjustmentReconciliation,
                    );
                } else {
                    setError(result.error);
                }
            })
            .catch(() => {
                if (active) setError('Rekap per produk belum dapat dimuat.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
        // Compare by time: callers may pass a new Date for the same period each render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startDate.getTime(), endDate.getTime()]);

    return { data, loading, error };
}

function RecapToolbar({
    filter,
    onFilter,
    countFor,
    units,
    unit,
    onUnit,
    query,
    onQuery,
    onDownload,
}: {
    filter: InventoryAdjustmentRecapFilter;
    onFilter: (value: InventoryAdjustmentRecapFilter) => void;
    countFor: (value: InventoryAdjustmentRecapFilter) => number;
    units: readonly string[];
    unit: string;
    onUnit: (value: string) => void;
    query: string;
    onQuery: (value: string) => void;
    onDownload: () => void;
}) {
    return (
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
            <div
                role="group"
                aria-label="Saring produk"
                className="flex flex-wrap gap-2"
            >
                {FILTERS.map((option) => (
                    <Button
                        key={option.value}
                        size="sm"
                        variant={
                            filter === option.value ? 'default' : 'outline'
                        }
                        aria-pressed={filter === option.value}
                        onClick={() => onFilter(option.value)}
                    >
                        {option.label} ({countFor(option.value)})
                    </Button>
                ))}
            </div>
            <div className="flex flex-wrap gap-2">
                {units.length > 1 && (
                    <NativeSelect
                        aria-label="Satuan"
                        className="w-auto"
                        value={unit}
                        onChange={(e) => onUnit(e.target.value)}
                    >
                        <option value={ALL_UNITS}>Semua satuan</option>
                        {units.map((value) => (
                            <option key={value} value={value}>
                                {value}
                            </option>
                        ))}
                    </NativeSelect>
                )}
                <Input
                    type="search"
                    aria-label="Cari produk"
                    placeholder="Cari produk…"
                    className="w-auto sm:w-56"
                    value={query}
                    onChange={(e) => onQuery(e.target.value)}
                />
                <Button variant="outline" size="sm" onClick={onDownload}>
                    <Download className="h-4 w-4" />
                    Unduh CSV
                </Button>
            </div>
        </div>
    );
}

export function InventoryAdjustmentProductRecap({
    startDate,
    endDate,
}: InventoryAdjustmentProductRecapProps) {
    const { data, loading, error } = useReconciliation(startDate, endDate);
    const [filter, setFilter] = useState<InventoryAdjustmentRecapFilter>('ALL');
    const [unit, setUnit] = useState<string>(ALL_UNITS);
    const [query, setQuery] = useState('');
    const [sort, setSort] =
        useState<InventoryAdjustmentRecapSort>(DEFAULT_RECAP_SORT);
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const rows = useMemo(
        () => (data ? buildInventoryAdjustmentRecap(data.events) : []),
        [data],
    );
    const summary = useMemo(
        () => summarizeInventoryAdjustmentRecap(rows),
        [rows],
    );
    const unitSummary = useMemo(
        () => summarizeInventoryAdjustmentRecapByUnit(rows),
        [rows],
    );
    const units = useMemo(() => listInventoryAdjustmentUnits(rows), [rows]);
    const visibleRows = useMemo(
        () =>
            sortInventoryAdjustmentRecap(
                filterInventoryAdjustmentRecap(rows, filter, query, unit),
                sort,
            ),
        [rows, filter, query, unit, sort],
    );

    if (loading) {
        return (
            <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground">
                <LoaderCircle className="h-5 w-5 animate-spin" />
                Memuat rekap per produk...
            </div>
        );
    }
    if (error) {
        return (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
                {error}
            </div>
        );
    }
    if (rows.length === 0) {
        return (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                Tidak ada selisih stok pada periode ini.
            </div>
        );
    }

    const sortHead = (
        column: InventoryAdjustmentRecapSortColumn,
        label: string,
        className = 'text-right',
    ) => (
        <SortableTableHead
            sortable
            className={className}
            direction={sort.column === column ? sort.direction : false}
            onSort={() =>
                setSort((current) =>
                    nextInventoryAdjustmentRecapSort(column, current),
                )
            }
        >
            {label}
        </SortableTableHead>
    );

    const handleDownload = () =>
        downloadCsv(
            inventoryAdjustmentRecapCsvFilename(
                toBusinessDateString(startDate),
                toBusinessDateString(endDate),
            ),
            [...INVENTORY_ADJUSTMENT_RECAP_CSV_HEADERS],
            inventoryAdjustmentRecapCsvRows(visibleRows),
        );

    return (
        <div className="min-w-0 space-y-4">
            <InventoryAdjustmentRecapSummaryPanel
                summary={summary}
                units={unitSummary}
            />
            <RecapToolbar
                filter={filter}
                onFilter={setFilter}
                countFor={(value) =>
                    filterInventoryAdjustmentRecap(rows, value, '', unit).length
                }
                units={units}
                unit={unit}
                onUnit={setUnit}
                query={query}
                onQuery={setQuery}
                onDownload={handleDownload}
            />

            <div className="min-w-0 rounded-lg border">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead className="w-8 px-2">
                                <span className="sr-only">Kejadian</span>
                            </TableHead>
                            {sortHead('product', 'Produk', '')}
                            {sortHead('qtyGain', 'Qty lebih')}
                            {sortHead('qtyLoss', 'Qty kurang')}
                            {sortHead('qtyNet', 'Qty bersih')}
                            {sortHead('qtyOffset', 'Saling tutup')}
                            {sortHead('amountGain', 'Rp lebih')}
                            {sortHead('amountLoss', 'Rp kurang')}
                            {sortHead('amountNet', 'Rp bersih')}
                            {sortHead('eventCount', 'Kejadian')}
                            <TableHead>Pola</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visibleRows.length === 0 ? (
                            <TableRow>
                                <TableCell
                                    colSpan={COLUMN_COUNT}
                                    className="py-6 text-center text-muted-foreground"
                                >
                                    Tidak ada produk yang cocok dengan saringan.
                                </TableCell>
                            </TableRow>
                        ) : (
                            visibleRows.map((row) => (
                                <Fragment key={row.productVariantId}>
                                    <RecapRow
                                        row={row}
                                        expanded={
                                            expandedId === row.productVariantId
                                        }
                                        onToggle={() =>
                                            setExpandedId((current) =>
                                                current === row.productVariantId
                                                    ? null
                                                    : row.productVariantId,
                                            )
                                        }
                                    />
                                    {expandedId === row.productVariantId && (
                                        <RecapEventsRow row={row} />
                                    )}
                                </Fragment>
                            ))
                        )}
                    </TableBody>
                </Table>
            </div>
            <p className="text-xs text-muted-foreground">
                {sort.column === 'impact'
                    ? 'Diurutkan dari dampak bersih terbesar (lebih maupun kurang). '
                    : ''}
                “Saling tutup” = qty yang lebih kecil dibagi yang lebih besar;
                mendekati 100% berarti fisiknya hampir impas (kemungkinan salah
                hitung/catat). Urutkan qty per satuan agar adil.
            </p>
        </div>
    );
}
