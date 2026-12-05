'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import type { EmployeeAttendanceRate } from '@/services/hrd/employee-attendance-rate';
import { formatRate, rateToneClass } from './attendance-overview-format';

const COLLAPSED_ROWS = 10;
const EMPTY_TEXT = 'Tidak ada karyawan yang cocok.';
const MOBILE_LIST_LABEL = 'Persentase masuk per karyawan (ringkas)';

interface Props {
    rows: EmployeeAttendanceRate[];
    /** Hide the link to /hrd/attendance for roles without HRD page access. */
    showRecapLink?: boolean;
}

function matches(row: EmployeeAttendanceRate, query: string): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return (
        row.name.toLowerCase().includes(needle) ||
        row.code.toLowerCase().includes(needle)
    );
}

function RateBar({
    rate,
    className = '',
}: {
    rate: number | null;
    className?: string;
}) {
    return (
        <div
            className={`h-2 overflow-hidden rounded-full bg-muted ${className}`}
            aria-hidden="true"
        >
            <div
                className={`h-full ${rateToneClass(rate)}`}
                style={{ width: `${rate ?? 0}%` }}
            />
        </div>
    );
}

function RateCell({ rate }: { rate: number | null }) {
    return (
        <div className="flex min-w-[140px] items-center gap-2">
            <RateBar rate={rate} className="flex-1" />
            <span className="w-14 text-right font-semibold tabular-nums">
                {formatRate(rate)}
            </span>
        </div>
    );
}

function RateTableRow({ row }: { row: EmployeeAttendanceRate }) {
    return (
        <TableRow>
            <TableCell>
                <p className="font-medium">{row.name}</p>
                <p className="text-xs text-muted-foreground">{row.code}</p>
            </TableCell>
            <TableCell>
                <RateCell rate={row.rate} />
            </TableCell>
            <TableCell className="text-right tabular-nums">
                {row.present} / {row.workingDays}
            </TableCell>
            <TableCell className="text-right tabular-nums">
                {row.late}
            </TableCell>
            <TableCell className="text-right tabular-nums">
                {row.onLeave}
            </TableCell>
            <TableCell className="text-right tabular-nums">
                {row.absent}
            </TableCell>
            <TableCell className="text-right tabular-nums">
                {row.noRecord}
            </TableCell>
        </TableRow>
    );
}

function RateTable({ rows }: { rows: EmployeeAttendanceRate[] }) {
    return (
        <Table aria-label="Persentase masuk per karyawan">
            <TableHeader>
                <TableRow>
                    <TableHead>Karyawan</TableHead>
                    <TableHead>% masuk</TableHead>
                    <TableHead className="text-right">
                        Hadir / hari kerja
                    </TableHead>
                    <TableHead className="text-right">Terlambat</TableHead>
                    <TableHead className="text-right">Izin</TableHead>
                    <TableHead className="text-right">Alpa</TableHead>
                    <TableHead className="text-right">Tanpa catatan</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {rows.length === 0 ? (
                    <TableRow>
                        <TableCell
                            colSpan={7}
                            className="text-center text-muted-foreground"
                        >
                            {EMPTY_TEXT}
                        </TableCell>
                    </TableRow>
                ) : (
                    rows.map((row) => (
                        <RateTableRow key={row.employeeId} row={row} />
                    ))
                )}
            </TableBody>
        </Table>
    );
}

/** Only the non-zero counts, so a clean row stays short on a phone. */
function AttendanceChips({ row }: { row: EmployeeAttendanceRate }) {
    const counts = [
        { label: 'Terlambat', value: row.late },
        { label: 'Izin', value: row.onLeave },
        { label: 'Alpa', value: row.absent },
        { label: 'Tanpa catatan', value: row.noRecord },
    ];
    return (
        <>
            {counts
                .filter((count) => count.value > 0)
                .map((count) => (
                    <span
                        key={count.label}
                        className="rounded-full border px-2 py-0.5 text-[11px]"
                    >
                        {`${count.label} ${count.value}`}
                    </span>
                ))}
        </>
    );
}

function EmployeeRateCard({ row }: { row: EmployeeAttendanceRate }) {
    return (
        <li className="space-y-2 rounded-md border p-3">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <p className="truncate font-medium">{row.name}</p>
                    <p className="text-xs text-muted-foreground">{row.code}</p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">
                    {formatRate(row.rate)}
                </span>
            </div>
            <RateBar rate={row.rate} className="w-full" />
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span>{`Hadir ${row.present}/${row.workingDays} hari`}</span>
                <AttendanceChips row={row} />
            </div>
        </li>
    );
}

function MobileRateList({ rows }: { rows: EmployeeAttendanceRate[] }) {
    if (rows.length === 0) {
        return (
            <p className="py-4 text-center text-sm text-muted-foreground sm:hidden">
                {EMPTY_TEXT}
            </p>
        );
    }
    return (
        <ul aria-label={MOBILE_LIST_LABEL} className="space-y-2 sm:hidden">
            {rows.map((row) => (
                <EmployeeRateCard key={row.employeeId} row={row} />
            ))}
        </ul>
    );
}

/** Per-employee attendance rate, lowest first. */
export function EmployeeAttendanceRateTable({
    rows,
    showRecapLink = true,
}: Props) {
    const [query, setQuery] = useState('');
    const [isExpanded, setIsExpanded] = useState(false);
    const filtered = useMemo(
        () => rows.filter((row) => matches(row, query)),
        [rows, query],
    );
    const visible =
        isExpanded || query ? filtered : filtered.slice(0, COLLAPSED_ROWS);
    const hiddenCount = filtered.length - visible.length;

    return (
        <div className="min-w-0 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Input
                    aria-label="Cari karyawan"
                    placeholder="Cari nama atau kode…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-11 sm:h-9 sm:max-w-xs"
                />
                {showRecapLink && (
                    <Link
                        href="/hrd/attendance"
                        className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
                    >
                        Detail per hari di Absensi →
                    </Link>
                )}
            </div>
            <MobileRateList rows={visible} />
            <div className="hidden min-w-0 overflow-x-auto rounded-md border sm:block">
                <RateTable rows={visible} />
            </div>
            {hiddenCount > 0 && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full min-h-11 sm:w-auto sm:min-h-0"
                    onClick={() => setIsExpanded(true)}
                >
                    Tampilkan semua ({filtered.length} karyawan)
                </Button>
            )}
        </div>
    );
}
