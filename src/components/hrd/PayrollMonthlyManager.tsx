'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
    listPayrollPeriods,
    generatePayslips,
} from '@/actions/hrd/payroll-monthly';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import {
    GenerateWarningsDialog,
    type GenerateWarning,
} from './GenerateWarningsDialog';

type Period = {
    id: string;
    year: number;
    month: number;
    status: 'OPEN' | 'CLOSED';
    closedAt: string | Date | null;
};

type PendingWarnings = { periodId: string; warnings: GenerateWarning[] };

const MONTH_NAMES = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
];

const PERIOD_STATUS_LABEL: Record<'OPEN' | 'CLOSED', string> = {
    OPEN: 'Terbuka',
    CLOSED: 'Ditutup',
};
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

function badgeClass(s: 'OPEN' | 'CLOSED') {
    return s === 'OPEN'
        ? 'bg-green-500/10 text-green-700'
        : 'bg-muted text-muted-foreground';
}

export function PayrollMonthlyManager() {
    const router = useRouter();
    const [periods, setPeriods] = useState<Period[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [genOpen, setGenOpen] = useState(false);
    const [genForm, setGenForm] = useState({
        year: new Date().getFullYear(),
        month: new Date().getMonth() + 1,
    });
    const [genLoading, setGenLoading] = useState(false);
    const [pendingWarnings, setPendingWarnings] =
        useState<PendingWarnings | null>(null);

    const load = async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await listPayrollPeriods();
            if (res.success) {
                setPeriods(res.data ?? []);
            } else {
                setPeriods([]);
                setLoadError(res.error || 'Gagal memuat periode gaji');
            }
        } catch {
            setPeriods([]);
            setLoadError('Gagal memuat periode gaji');
        } finally {
            setLoading(false);
        }
    };
    const isYearValid =
        Number.isInteger(genForm.year) &&
        genForm.year >= MIN_YEAR &&
        genForm.year <= MAX_YEAR;

    useEffect(() => {
        load();
    }, []);

    const handleGenerate = async () => {
        setGenLoading(true);
        try {
            const res = await generatePayslips({
                year: genForm.year,
                month: genForm.month,
            });
            if (res.success) {
                const r = res.data!;
                toast.success(
                    `${r.created} slip gaji dibuat (${r.skipped} dilewati)`,
                );
                setGenOpen(false);
                load();
                const warnings = r.warnings ?? [];
                if (warnings.length > 0) {
                    // Show the warnings first; navigate once they are acknowledged.
                    setPendingWarnings({ periodId: r.periodId, warnings });
                } else {
                    router.push(`/hrd/payroll-monthly/${r.periodId}`);
                }
            } else {
                toast.error(res.error || 'Gagal membuat slip gaji');
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Gagal membuat slip gaji');
        } finally {
            setGenLoading(false);
        }
    };

    const closeWarnings = () => {
        if (!pendingWarnings) return;
        router.push(`/hrd/payroll-monthly/${pendingWarnings.periodId}`);
        setPendingWarnings(null);
    };

    return (
        <div className="space-y-4">
            <GenerateWarningsDialog
                warnings={pendingWarnings?.warnings ?? []}
                onClose={closeWarnings}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                    Pilih periode, atau buat slip gaji bulan baru.
                </p>
                <Button size="sm" onClick={() => setGenOpen((o) => !o)}>
                    {genOpen ? 'Tutup' : 'Buat slip gaji bulan baru'}
                </Button>
            </div>

            {genOpen && (
                <Card className="bg-background/40 border-white/5">
                    <CardContent className="p-4 flex flex-wrap items-end gap-3">
                        <div className="space-y-1">
                            <label
                                htmlFor="payroll-gen-year"
                                className="text-xs font-semibold"
                            >
                                Tahun
                            </label>
                            <input
                                id="payroll-gen-year"
                                type="number"
                                min={MIN_YEAR}
                                max={MAX_YEAR}
                                value={genForm.year}
                                onChange={(e) =>
                                    setGenForm({
                                        ...genForm,
                                        year: Number(e.target.value),
                                    })
                                }
                                className="rounded-md border bg-background px-2 py-1 text-sm w-24"
                            />
                        </div>
                        <div className="space-y-1">
                            <label
                                htmlFor="payroll-gen-month"
                                className="text-xs font-semibold"
                            >
                                Bulan
                            </label>
                            <select
                                id="payroll-gen-month"
                                value={genForm.month}
                                onChange={(e) =>
                                    setGenForm({
                                        ...genForm,
                                        month: Number(e.target.value),
                                    })
                                }
                                className="rounded-md border bg-background px-2 py-1 text-sm h-9"
                            >
                                {MONTH_NAMES.map((m, i) => (
                                    <option key={i} value={i + 1}>
                                        {m}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <Button
                            size="sm"
                            onClick={handleGenerate}
                            disabled={genLoading || !isYearValid}
                        >
                            {genLoading
                                ? 'Memproses…'
                                : isYearValid
                                  ? `Buat slip ${MONTH_NAMES[genForm.month - 1]} ${genForm.year}`
                                  : 'Isi tahun yang valid'}
                        </Button>
                    </CardContent>
                </Card>
            )}

            <div className="rounded-lg border overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left">
                        <tr>
                            <th className="p-2">Periode</th>
                            <th className="p-2">Status</th>
                            <th className="p-2">Ditutup</th>
                            <th className="p-2">
                                <span className="sr-only">Aksi</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && (
                            <tr>
                                <td
                                    colSpan={4}
                                    className="p-4 text-center text-muted-foreground"
                                >
                                    Memuat…
                                </td>
                            </tr>
                        )}
                        {!loading && loadError && (
                            <tr>
                                <td
                                    colSpan={4}
                                    role="alert"
                                    className="p-4 text-center text-destructive"
                                >
                                    {loadError}{' '}
                                    <Button
                                        size="sm"
                                        variant="link"
                                        className="h-auto p-0"
                                        onClick={load}
                                    >
                                        Coba lagi
                                    </Button>
                                </td>
                            </tr>
                        )}
                        {!loading && !loadError && periods.length === 0 && (
                            <tr>
                                <td
                                    colSpan={4}
                                    className="p-4 text-center text-muted-foreground"
                                >
                                    Belum ada periode. Buat slip gaji bulan baru.
                                </td>
                            </tr>
                        )}
                        {periods.map((p) => (
                            <tr
                                key={p.id}
                                className="border-t hover:bg-muted/20 cursor-pointer"
                                onClick={() =>
                                    router.push(`/hrd/payroll-monthly/${p.id}`)
                                }
                            >
                                <td className="p-2 font-medium">
                                    {MONTH_NAMES[p.month - 1]} {p.year}
                                </td>
                                <td className="p-2">
                                    <span
                                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badgeClass(p.status)}`}
                                    >
                                        {PERIOD_STATUS_LABEL[p.status] ?? p.status}
                                    </span>
                                </td>
                                <td className="p-2 text-xs text-muted-foreground">
                                    {p.closedAt
                                        ? format(
                                              new Date(p.closedAt),
                                              'dd MMM yyyy HH:mm',
                                              { locale: id },
                                          )
                                        : '—'}
                                </td>
                                <td className="p-2 text-right">
                                    <Button
                                        asChild
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-xs"
                                    >
                                        <Link
                                            href={`/hrd/payroll-monthly/${p.id}`}
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            Buka →
                                        </Link>
                                    </Button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
