'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { formatOvertimeHours } from '@/lib/hrd/overtime-presets';
import { cn } from '@/lib/utils/utils';
import type {
    ManualOvertimeBasis,
    OvertimeSource,
} from '@/services/hrd/weekly-payroll-policy';
import {
    OvertimeActionDialog,
    type OvertimeAction,
    type OvertimeActionTarget,
} from './OvertimeActionDialog';
import { OvertimeRecordDialog } from './OvertimeRecordDialog';
import {
    OVERTIME_FILTERS,
    OVERTIME_SOURCE_LABEL,
    OVERTIME_STATUS_BADGE,
    OVERTIME_STATUS_LABEL,
    type OvertimeRequestSourceLabel,
    type OvertimeStatus,
    overtimePolicyNote,
    paysApprovedHoursInFull,
} from './overtime-labels';

export interface OvertimeRow {
    id: string;
    employeeCode: string;
    employeeName: string;
    workDate: string;
    hours: number;
    attendanceOvertimeHours: number;
    reason: string | null;
    source: OvertimeRequestSourceLabel;
    status: OvertimeStatus;
    reviewedByName: string | null;
    reviewNotes: string | null;
}

interface Props {
    requests: ReadonlyArray<OvertimeRow>;
    employees: ReadonlyArray<{ id: string; code: string; name: string }>;
    today: string;
    overtimeSource: OvertimeSource;
    manualOvertimeBasis: ManualOvertimeBasis;
    canEdit: boolean;
    activeFilter: OvertimeStatus | 'ALL';
}

function formatDate(isoDate: string): string {
    return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('id-ID', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    });
}

function summaryOf(row: OvertimeRow): string {
    return `${row.employeeCode} — ${row.employeeName}, ${formatDate(row.workDate)}, ${formatOvertimeHours(row.hours)}`;
}

/** Jam yang akan dibayar pada mode MANUAL dasar absensi: dibatasi jam lembur absensi. */
function paidHoursHint(row: OvertimeRow, isPaidInFull: boolean): string | null {
    if (isPaidInFull) return null;
    if (row.status !== 'APPROVED' && row.status !== 'PENDING') return null;
    if (row.attendanceOvertimeHours >= row.hours) return null;
    return `Absensi hanya mencatat ${formatOvertimeHours(row.attendanceOvertimeHours)} lebih dari jam shift`;
}

function RowActions({
    row,
    onAction,
}: {
    row: OvertimeRow;
    onAction: (action: OvertimeAction, row: OvertimeRow) => void;
}) {
    if (row.status === 'PENDING') {
        return (
            <div className="flex justify-end gap-2">
                <Button size="sm" onClick={() => onAction('APPROVE', row)}>
                    Setujui
                </Button>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onAction('REJECT', row)}
                >
                    Tolak
                </Button>
            </div>
        );
    }
    if (row.status === 'APPROVED') {
        return (
            <div className="flex justify-end">
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onAction('CANCEL', row)}
                >
                    Batalkan
                </Button>
            </div>
        );
    }
    return null;
}

export function OvertimeRequestsManager({
    requests,
    employees,
    today,
    overtimeSource,
    manualOvertimeBasis,
    canEdit,
    activeFilter,
}: Props) {
    const router = useRouter();
    const [action, setAction] = useState<OvertimeAction | null>(null);
    const [target, setTarget] = useState<OvertimeActionTarget | null>(null);
    const note = overtimePolicyNote(overtimeSource, manualOvertimeBasis);
    const isPaidInFull = paysApprovedHoursInFull(
        overtimeSource,
        manualOvertimeBasis,
    );

    const openAction = (next: OvertimeAction, row: OvertimeRow) => {
        setAction(next);
        setTarget({ id: row.id, summary: summaryOf(row) });
    };
    const closeAction = () => {
        setAction(null);
        setTarget(null);
    };

    return (
        <div className="space-y-4">
            <Alert
                variant={note.tone === 'warning' ? 'destructive' : 'default'}
            >
                <AlertDescription>
                    {note.text}{' '}
                    <Link
                        href="/hrd/payroll/rules"
                        className="font-medium underline"
                    >
                        Aturan Gaji Mingguan
                    </Link>
                </AlertDescription>
            </Alert>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <nav
                    aria-label="Filter status"
                    className="flex flex-wrap gap-2"
                >
                    {OVERTIME_FILTERS.map((f) => (
                        <Link
                            key={f.value}
                            href={
                                f.value === 'ALL'
                                    ? '/hrd/overtime'
                                    : `/hrd/overtime?status=${f.value}`
                            }
                            aria-current={
                                activeFilter === f.value ? 'page' : undefined
                            }
                            className={cn(
                                'rounded-full border px-3 py-1 text-sm',
                                activeFilter === f.value
                                    ? 'bg-primary text-primary-foreground'
                                    : 'text-muted-foreground hover:bg-muted',
                            )}
                        >
                            {f.label}
                        </Link>
                    ))}
                </nav>
                {canEdit && (
                    <OvertimeRecordDialog
                        employees={employees}
                        today={today}
                        onSaved={() => router.refresh()}
                    />
                )}
            </div>

            {requests.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                    Belum ada pengajuan lembur.
                </p>
            ) : (
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Tanggal</TableHead>
                            <TableHead>Karyawan</TableHead>
                            <TableHead className="text-right">
                                Jam diajukan
                            </TableHead>
                            <TableHead className="text-right">
                                Lembur di absensi
                            </TableHead>
                            <TableHead>Keterangan</TableHead>
                            <TableHead>Status</TableHead>
                            {canEdit && (
                                <TableHead className="text-right">
                                    Aksi
                                </TableHead>
                            )}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {requests.map((row) => {
                            const hint = paidHoursHint(row, isPaidInFull);
                            return (
                                <TableRow key={row.id}>
                                    <TableCell className="whitespace-nowrap">
                                        {formatDate(row.workDate)}
                                    </TableCell>
                                    <TableCell>
                                        <div className="font-medium">
                                            {row.employeeName}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {row.employeeCode} ·{' '}
                                            {OVERTIME_SOURCE_LABEL[row.source]}
                                        </div>
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">
                                        {formatOvertimeHours(row.hours)}
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">
                                        {formatOvertimeHours(
                                            row.attendanceOvertimeHours,
                                        )}
                                        {hint && (
                                            <div className="text-xs text-amber-700">
                                                {hint}
                                            </div>
                                        )}
                                    </TableCell>
                                    <TableCell className="max-w-xs text-sm">
                                        {row.reason ?? '-'}
                                        {row.reviewNotes && (
                                            <div className="text-xs text-muted-foreground">
                                                Catatan: {row.reviewNotes}
                                            </div>
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        <span
                                            className={cn(
                                                'rounded-full px-2 py-0.5 text-xs font-medium',
                                                OVERTIME_STATUS_BADGE[
                                                    row.status
                                                ],
                                            )}
                                        >
                                            {OVERTIME_STATUS_LABEL[row.status]}
                                        </span>
                                        {row.reviewedByName && (
                                            <div className="mt-1 text-xs text-muted-foreground">
                                                oleh {row.reviewedByName}
                                            </div>
                                        )}
                                    </TableCell>
                                    {canEdit && (
                                        <TableCell>
                                            <RowActions
                                                row={row}
                                                onAction={openAction}
                                            />
                                        </TableCell>
                                    )}
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
            )}

            <OvertimeActionDialog
                action={action}
                target={target}
                onClose={closeAction}
                onDone={() => {
                    closeAction();
                    router.refresh();
                }}
            />
        </div>
    );
}
