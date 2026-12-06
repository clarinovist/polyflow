'use client';

import React, { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import type { MobileTeamAttendanceResult } from '@/actions/production/mobile-supervisor';
import { formatWIB } from '@/lib/utils/timezone';
import { MobileReadError } from '@/components/mobile/MobileReadError';

function fmtTime(iso: string | null): string {
    if (!iso) return '-';
    try {
        return formatWIB(new Date(iso), 'HH:mm');
    } catch {
        return '-';
    }
}

interface Props {
    initialData: MobileTeamAttendanceResult | null;
    initialFilters: {
        date?: string;
        workShiftId?: string;
        status?: string;
        q?: string;
        role?: string;
    };
}

const STATUS_OPTIONS = [
    { value: 'ALL', label: 'Semua Status' },
    { value: 'PRESENT', label: 'Hadir' },
    { value: 'ABSENT', label: 'Tidak Hadir' },
    { value: 'ON_LEAVE', label: 'Cuti/Izin' },
    { value: 'NO_RECORD', label: 'Belum Absen' },
];

const ROLE_OPTIONS = [
    { value: 'ALL', label: 'Semua Role' },
    { value: 'OPERATOR', label: 'Operator' },
    { value: 'HELPER', label: 'Helper' },
    { value: 'PACKER', label: 'Packer' },
];

export function AttendanceClient({ initialData, initialFilters }: Props) {
    const router = useRouter();
    const [date, setDate] = useState(
        initialFilters.date || initialData?.date || '',
    );
    const [shift, setShift] = useState(initialFilters.workShiftId || '');
    const [status, setStatus] = useState(initialFilters.status || 'ALL');
    const [q, setQ] = useState(initialFilters.q || '');
    const [role, setRole] = useState(initialFilters.role || 'ALL');

    const data = initialData;

    const applyFilters = () => {
        const params = new URLSearchParams();
        if (date) params.set('date', date);
        if (shift) params.set('shift', shift);
        if (status && status !== 'ALL') params.set('status', status);
        if (q.trim()) params.set('q', q.trim());
        if (role && role !== 'ALL') params.set('role', role);
        router.push(`/production/mobile/attendance?${params.toString()}`);
    };

    const summary = useMemo(() => {
        if (!data) return null;
        return {
            total: data.totalEmployees,
            present: data.presentCount,
            absent: data.absentCount,
            leave: data.onLeaveCount,
            noRecord: data.noRecordCount,
        };
    }, [data]);

    if (!data) {
        return (
            <MobileReadError title="Rekap absensi produksi belum tersedia" />
        );
    }

    return (
        <div className="space-y-4">
            {/* Summary chips */}
            {summary && (
                <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-card p-3 border">
                        <div className="text-xs text-muted-foreground">
                            Total Karyawan
                        </div>
                        <div className="font-mono text-lg font-bold tabular-nums">
                            {summary.total}
                        </div>
                    </div>
                    <div className="rounded-lg bg-kiosk-go-soft p-3 border">
                        <div className="text-xs text-kiosk-go-ink">Hadir</div>
                        <div className="font-mono text-lg font-bold tabular-nums text-kiosk-go-ink">
                            {summary.present}
                        </div>
                    </div>
                    <div className="rounded-lg bg-kiosk-stop-soft p-3 border">
                        <div className="text-xs text-kiosk-stop-ink">
                            Tidak Hadir
                        </div>
                        <div className="font-mono text-lg font-bold tabular-nums text-kiosk-stop-ink">
                            {summary.absent}
                        </div>
                    </div>
                    <div className="rounded-lg bg-kiosk-warn-soft p-3 border">
                        <div className="text-xs text-kiosk-warn-ink">
                            Cuti/Izin
                        </div>
                        <div className="font-mono text-lg font-bold tabular-nums text-kiosk-warn-ink">
                            {summary.leave}
                        </div>
                    </div>
                </div>
            )}

            <p className="text-sm text-muted-foreground">
                Belum tercatat: {data.noRecordCount}. Ini tidak berarti tidak
                hadir; shift mungkin belum dimulai. Ringkasan mengikuti filter.
            </p>

            {/* Filters */}
            <div className="rounded-lg bg-card p-3 border space-y-3 [&_input]:min-h-11 [&_select]:min-h-11 [&_button]:min-h-11">
                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <label className="text-xs font-medium text-muted-foreground">
                            Tanggal
                        </label>
                        <input
                            type="date"
                            aria-label="Tanggal absensi"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        />
                    </div>
                    <div>
                        <label className="text-xs font-medium text-muted-foreground">
                            Shift
                        </label>
                        <select
                            aria-label="Shift"
                            value={shift}
                            onChange={(e) => setShift(e.target.value)}
                            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        >
                            <option value="">Semua Shift</option>
                            {data.shifts.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {s.name}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <label className="text-xs font-medium text-muted-foreground">
                            Status
                        </label>
                        <select
                            aria-label="Status absensi"
                            value={status}
                            onChange={(e) => setStatus(e.target.value)}
                            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        >
                            {STATUS_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="text-xs font-medium text-muted-foreground">
                            Role
                        </label>
                        <select
                            aria-label="Peran karyawan"
                            value={role}
                            onChange={(e) => setRole(e.target.value)}
                            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        >
                            {ROLE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div>
                    <label className="text-xs font-medium text-muted-foreground">
                        Cari Nama/Kode
                    </label>
                    <input
                        type="text"
                        placeholder="Ketik nama atau kode..."
                        value={q}
                        onChange={(e) => setQ(e.target.value)}
                        className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    />
                </div>

                <button
                    onClick={applyFilters}
                    className="w-full rounded-md bg-brand-teal py-2 text-sm font-semibold text-white hover:bg-brand-teal/90"
                >
                    Terapkan Filter
                </button>
            </div>

            {/* Records list */}
            <div className="space-y-2">
                {data.records.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                        Tidak ada data untuk filter ini.
                    </p>
                ) : (
                    data.records.map((rec) => (
                        <div
                            key={rec.employeeId}
                            className="rounded-lg border bg-card p-3"
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-semibold text-foreground truncate">
                                            {rec.employeeName}
                                        </span>
                                        {rec.isLate && (
                                            <span className="shrink-0 rounded bg-kiosk-stop-soft px-1.5 py-0.5 text-xs font-bold text-kiosk-stop-ink">
                                                Terlambat
                                            </span>
                                        )}
                                    </div>
                                    <div className="mt-0.5 text-xs text-muted-foreground">
                                        {rec.employeeCode} • {rec.employeeRole}{' '}
                                        {rec.shiftName
                                            ? `• ${rec.shiftName}`
                                            : ''}
                                    </div>
                                </div>
                                <span
                                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                                        rec.status === 'PRESENT'
                                            ? 'bg-kiosk-go-soft text-kiosk-go-ink'
                                            : rec.status === 'ABSENT'
                                              ? 'bg-kiosk-stop-soft text-kiosk-stop-ink'
                                              : rec.status === 'ON_LEAVE'
                                                ? 'bg-kiosk-warn-soft text-kiosk-warn-ink'
                                                : 'bg-muted text-muted-foreground'
                                    }`}
                                >
                                    {rec.status === 'PRESENT'
                                        ? 'Hadir'
                                        : rec.status === 'ABSENT'
                                          ? 'Absen'
                                          : rec.status === 'ON_LEAVE'
                                            ? 'Cuti'
                                            : 'Belum Absen'}
                                </span>
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                                <div>
                                    <div className="text-muted-foreground">
                                        Masuk
                                    </div>
                                    <div className="font-semibold">
                                        {fmtTime(rec.clockInAt)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-muted-foreground">
                                        Pulang
                                    </div>
                                    <div className="font-semibold">
                                        {fmtTime(rec.clockOutAt)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-muted-foreground">
                                        Jam Kerja
                                    </div>
                                    <div className="font-semibold">
                                        {rec.actualHours != null
                                            ? `${rec.actualHours}h`
                                            : '-'}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
