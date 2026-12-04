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

interface Props {
    rows: EmployeeAttendanceRate[];
    /** Hide the link to /hrd/attendance for roles without HRD page access. */
    showRecapLink?: boolean;
}

function matches(row: EmployeeAttendanceRate, query: string): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return row.name.toLowerCase().includes(needle) || row.code.toLowerCase().includes(needle);
}

function RateCell({ rate }: { rate: number | null }) {
    return (
        <div className="flex min-w-[140px] items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className={`h-full ${rateToneClass(rate)}`} style={{ width: `${rate ?? 0}%` }} />
            </div>
            <span className="w-14 text-right font-semibold tabular-nums">{formatRate(rate)}</span>
        </div>
    );
}

/** Per-employee attendance rate, lowest first. */
export function EmployeeAttendanceRateTable({ rows, showRecapLink = true }: Props) {
    const [query, setQuery] = useState('');
    const [isExpanded, setIsExpanded] = useState(false);
    const filtered = useMemo(() => rows.filter((row) => matches(row, query)), [rows, query]);
    const visible = isExpanded || query ? filtered : filtered.slice(0, COLLAPSED_ROWS);
    const hiddenCount = filtered.length - visible.length;

    return (
        <div className="min-w-0 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Input
                    aria-label="Cari karyawan"
                    placeholder="Cari nama atau kode…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-9 sm:max-w-xs"
                />
                {showRecapLink && (
                    <Link href="/hrd/attendance" className="text-sm font-medium text-primary hover:underline">
                        Detail per hari di Absensi →
                    </Link>
                )}
            </div>
            <div className="min-w-0 overflow-x-auto rounded-md border">
                <Table aria-label="Persentase masuk per karyawan">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Karyawan</TableHead>
                            <TableHead>% masuk</TableHead>
                            <TableHead className="text-right">Hadir / hari kerja</TableHead>
                            <TableHead className="text-right">Terlambat</TableHead>
                            <TableHead className="text-right">Izin</TableHead>
                            <TableHead className="text-right">Alpa</TableHead>
                            <TableHead className="text-right">Tanpa catatan</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visible.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={7} className="text-center text-muted-foreground">
                                    Tidak ada karyawan yang cocok.
                                </TableCell>
                            </TableRow>
                        ) : (
                            visible.map((row) => (
                                <TableRow key={row.employeeId}>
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
                                    <TableCell className="text-right tabular-nums">{row.late}</TableCell>
                                    <TableCell className="text-right tabular-nums">{row.onLeave}</TableCell>
                                    <TableCell className="text-right tabular-nums">{row.absent}</TableCell>
                                    <TableCell className="text-right tabular-nums">{row.noRecord}</TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </div>
            {hiddenCount > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={() => setIsExpanded(true)}>
                    Tampilkan semua ({filtered.length} karyawan)
                </Button>
            )}
        </div>
    );
}
