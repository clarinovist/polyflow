'use client';

import { TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { cn } from '@/lib/utils/utils';
import {
    nextSort,
    type SortKey,
    type SortState,
} from './fixed-asset-report-view';

interface Column {
    label: string;
    sortKey?: SortKey;
    numeric?: boolean;
}

const COLUMNS: readonly Column[] = [
    { label: 'No' },
    { label: 'Kode', sortKey: 'assetCode' },
    { label: 'Nama', sortKey: 'name' },
    { label: 'Kategori' },
    { label: 'Lokasi', sortKey: 'locationName' },
    { label: 'Tgl Perolehan', sortKey: 'purchaseDate' },
    { label: 'Harga Perolehan', sortKey: 'purchaseValue', numeric: true },
    { label: 'Nilai Sisa', numeric: true },
    { label: 'Umur (bln)', numeric: true },
    { label: 'Penyusutan/bln', sortKey: 'monthlyDepreciation', numeric: true },
    { label: 'Bulan Terpakai', numeric: true },
    { label: 'Sisa Umur (bln)', sortKey: 'remainingMonths', numeric: true },
    {
        label: 'Akumulasi Penyusutan',
        sortKey: 'accumulatedDepreciation',
        numeric: true,
    },
    { label: 'Nilai Buku', sortKey: 'bookValue', numeric: true },
    { label: 'Status' },
    { label: 'Sumber' },
];

export const COLUMN_COUNT = COLUMNS.length;

interface Props {
    sort: SortState;
    onSortChange: (sort: SortState) => void;
}

export function FixedAssetTableHeader({ sort, onSortChange }: Props) {
    return (
        <TableHeader>
            <TableRow>
                {COLUMNS.map(({ label, sortKey, numeric }) => {
                    const className = numeric ? 'text-right' : undefined;
                    if (!sortKey) {
                        return (
                            <TableHead key={label} className={className}>
                                {label}
                            </TableHead>
                        );
                    }
                    return (
                        <SortableTableHead
                            key={label}
                            sortable
                            title="Urutkan"
                            className={cn(className, 'print:[&_button]:hidden')}
                            direction={sort.key === sortKey && sort.direction}
                            onSort={() => onSortChange(nextSort(sort, sortKey))}
                        >
                            {label}
                        </SortableTableHead>
                    );
                })}
            </TableRow>
        </TableHeader>
    );
}
