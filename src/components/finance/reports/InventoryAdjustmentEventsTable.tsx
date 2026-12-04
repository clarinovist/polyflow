'use client';

import Link from 'next/link';
import { Fragment, useMemo, useState } from 'react';
import {
    AlertTriangle,
    ChevronDown,
    ChevronRight,
    Download,
    ExternalLink,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import {
    Table,
    TableBody,
    TableCell,
    TableFooter,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { downloadCsv } from '@/lib/utils/csv-export';
import { formatQuantity, formatRupiah } from '@/lib/utils/utils';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';
import {
    formatSignedQuantity,
    signedToneClass,
    sourceHref,
    stockCardHref,
} from './inventory-adjustment-format';
import {
    INVENTORY_ADJUSTMENT_CSV_HEADERS,
    type InventoryAdjustmentSortColumn,
    type InventoryAdjustmentSortKey,
    inventoryAdjustmentCsvRows,
    inventoryAdjustmentSortDirection,
    nextInventoryAdjustmentSortKey,
    searchInventoryAdjustmentEvents,
    sortInventoryAdjustmentEvents,
} from './inventory-adjustment-table';

const COLUMN_COUNT = 9;

interface InventoryAdjustmentEventsTableProps {
    events: readonly InventoryAdjustmentReportEvent[];
    csvFilename: string;
}

const signedQuantity = (event: InventoryAdjustmentReportEvent) =>
    event.direction === 'LOSS' ? -event.quantity : event.quantity;

function EventDetailRow({ event }: { event: InventoryAdjustmentReportEvent }) {
    return (
        <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableCell colSpan={COLUMN_COUNT} className="px-4 py-3">
                <div className="flex flex-col gap-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                    <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-3">
                        <div>
                            <dt className="text-muted-foreground">Alasan</dt>
                            <dd className="font-medium">{event.reason}</dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">Oleh</dt>
                            <dd className="font-medium">
                                {event.actorName ?? 'Tidak tercatat'}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">
                                No. jurnal
                            </dt>
                            <dd className="font-medium">
                                {event.journalNumber}
                            </dd>
                        </div>
                    </dl>
                    <div className="flex flex-wrap gap-2">
                        <Button asChild variant="outline" size="sm">
                            <Link
                                href={stockCardHref(
                                    event.productVariantId,
                                    event.effectiveDate,
                                )}
                            >
                                Kartu stok
                            </Link>
                        </Button>
                        <Button asChild variant="outline" size="sm">
                            <Link href={`/finance/journals/${event.journalId}`}>
                                Jurnal
                            </Link>
                        </Button>
                    </div>
                </div>
            </TableCell>
        </TableRow>
    );
}

function EventRow({
    event,
    expanded,
    onToggle,
}: {
    event: InventoryAdjustmentReportEvent;
    expanded: boolean;
    onToggle: () => void;
}) {
    const qty = signedQuantity(event);
    const hasOpname =
        event.systemQuantity !== null && event.countedQuantity !== null;
    return (
        <TableRow>
            <TableCell className="w-8 px-2">
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    aria-expanded={expanded}
                    aria-label={`Rincian ${event.productName} ${event.effectiveDate}`}
                    onClick={onToggle}
                >
                    {expanded ? (
                        <ChevronDown className="h-4 w-4" />
                    ) : (
                        <ChevronRight className="h-4 w-4" />
                    )}
                </Button>
            </TableCell>
            <TableCell className="whitespace-nowrap">
                {event.effectiveDate}
            </TableCell>
            <TableCell className="min-w-48 whitespace-normal">
                <span className="font-medium">{event.productName}</span>
                {event.variantName !== event.productName && (
                    <span className="block text-xs text-muted-foreground">
                        {event.variantName}
                    </span>
                )}
            </TableCell>
            <TableCell className="min-w-36 whitespace-normal">
                {event.locationName}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                {hasOpname
                    ? `${formatQuantity(event.systemQuantity)} → ${formatQuantity(event.countedQuantity)}`
                    : '—'}
            </TableCell>
            <TableCell
                className={`whitespace-nowrap text-right font-mono font-medium ${signedToneClass(qty)}`}
            >
                {formatSignedQuantity(qty, event.unit)}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono">
                {event.unitCost == null ? '—' : formatRupiah(event.unitCost)}
                {event.costBasis === 'INFERRED' && (
                    <span className="mt-0.5 flex items-center justify-end gap-1 font-sans text-xs text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="h-3 w-3" />
                        Biaya diinferensikan
                    </span>
                )}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono font-medium">
                {formatRupiah(event.amount)}
            </TableCell>
            <TableCell className="whitespace-nowrap">
                <Link
                    href={sourceHref(event.sourceType, event.sourceId)}
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                    aria-label={`Lihat sumber ${event.sourceLabel}`}
                >
                    {event.sourceLabel}
                    <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                {event.sourceType !== 'STOCK_OPNAME' && (
                    <Badge variant="outline" className="ml-2">
                        Penyesuaian
                    </Badge>
                )}
            </TableCell>
        </TableRow>
    );
}

export function InventoryAdjustmentEventsTable({
    events,
    csvFilename,
}: InventoryAdjustmentEventsTableProps) {
    const [sortKey, setSortKey] =
        useState<InventoryAdjustmentSortKey>('date-desc');
    const [query, setQuery] = useState('');
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const visibleEvents = useMemo(
        () =>
            sortInventoryAdjustmentEvents(
                searchInventoryAdjustmentEvents(events, query),
                sortKey,
            ),
        [events, query, sortKey],
    );
    const visibleTotal = visibleEvents.reduce(
        (total, event) => total + event.amount,
        0,
    );

    const sortHead = (
        column: InventoryAdjustmentSortColumn,
        label: string,
        className?: string,
    ) => (
        <SortableTableHead
            sortable
            className={className}
            direction={inventoryAdjustmentSortDirection(column, sortKey)}
            onSort={() =>
                setSortKey((current) =>
                    nextInventoryAdjustmentSortKey(column, current),
                )
            }
        >
            {label}
        </SortableTableHead>
    );

    const handleDownload = () =>
        downloadCsv(
            csvFilename,
            [...INVENTORY_ADJUSTMENT_CSV_HEADERS],
            inventoryAdjustmentCsvRows(visibleEvents),
        );

    return (
        <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Input
                    type="search"
                    aria-label="Cari kejadian stok"
                    placeholder="Cari produk, lokasi, atau sumber…"
                    className="sm:max-w-xs"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                <Button variant="outline" size="sm" onClick={handleDownload}>
                    <Download className="h-4 w-4" />
                    Unduh CSV
                </Button>
            </div>
            <div className="overflow-x-auto rounded-lg border">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead className="w-8 px-2">
                                <span className="sr-only">Rincian</span>
                            </TableHead>
                            {sortHead('date', 'Tanggal')}
                            {sortHead('product', 'Produk')}
                            {sortHead('location', 'Lokasi')}
                            <TableHead className="text-right">
                                Sistem → Opname
                            </TableHead>
                            {sortHead('quantity', 'Qty selisih', 'text-right')}
                            <TableHead className="text-right">
                                Unit cost
                            </TableHead>
                            {sortHead('amount', 'Nominal', 'text-right')}
                            <TableHead>Sumber</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visibleEvents.length === 0 ? (
                            <TableRow>
                                <TableCell
                                    colSpan={COLUMN_COUNT}
                                    className="py-6 text-center text-muted-foreground"
                                >
                                    Tidak ada kejadian yang cocok dengan
                                    pencarian.
                                </TableCell>
                            </TableRow>
                        ) : (
                            visibleEvents.map((event) => (
                                <Fragment key={event.journalId}>
                                    <EventRow
                                        event={event}
                                        expanded={
                                            expandedId === event.journalId
                                        }
                                        onToggle={() =>
                                            setExpandedId((current) =>
                                                current === event.journalId
                                                    ? null
                                                    : event.journalId,
                                            )
                                        }
                                    />
                                    {expandedId === event.journalId && (
                                        <EventDetailRow event={event} />
                                    )}
                                </Fragment>
                            ))
                        )}
                    </TableBody>
                    <TableFooter>
                        <TableRow>
                            <TableCell colSpan={7} className="font-semibold">
                                Total {visibleEvents.length} kejadian
                                {visibleEvents.length !== events.length &&
                                    ` (dari ${events.length})`}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right font-mono font-semibold">
                                {formatRupiah(visibleTotal)}
                            </TableCell>
                            <TableCell />
                        </TableRow>
                    </TableFooter>
                </Table>
            </div>
        </div>
    );
}
