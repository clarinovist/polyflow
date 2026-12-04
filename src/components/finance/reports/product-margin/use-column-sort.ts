'use client';

import { useMemo, useState } from 'react';
import type { TableSortDirection } from '@/components/ui/sortable-table-head';

/** Local column sort for small report tables; default = margin descending. */
export function useColumnSort<Row>(
    rows: Row[],
    initialKey: keyof Row & string,
) {
    type Key = keyof Row & string;
    const [sort, setSort] = useState<{ key: Key; direction: 'asc' | 'desc' }>({
        key: initialKey,
        direction: 'desc',
    });

    const sorted = useMemo(() => {
        const factor = sort.direction === 'asc' ? 1 : -1;
        return [...rows].sort((a, b) => {
            const left = a[sort.key];
            const right = b[sort.key];
            if (left === right) return 0;
            if (left === null || left === undefined) return 1;
            if (right === null || right === undefined) return -1;
            if (typeof left === 'number' && typeof right === 'number') {
                return (left - right) * factor;
            }
            return String(left).localeCompare(String(right), 'id') * factor;
        });
    }, [rows, sort]);

    const directionOf = (key: Key): TableSortDirection =>
        sort.key === key ? sort.direction : false;

    const toggle = (key: Key) =>
        setSort((current) => ({
            key,
            direction:
                current.key === key && current.direction === 'desc'
                    ? 'asc'
                    : 'desc',
        }));

    return { sorted, directionOf, toggle };
}
