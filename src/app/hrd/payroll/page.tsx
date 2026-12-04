import { getAllWeeklyPayroll } from '@/actions/hrd/payroll';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Download } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import Link from 'next/link';
import { UrlWeekPicker } from '@/components/common/url-week-picker';
import { startOfWeek, endOfWeek } from '@/services/hrd/week-range';
import {
    IncompleteDaysBadge,
    IncompleteDaysSummaryNotice,
} from '@/components/hrd/IncompleteDaysNotice';

function formatIdr(n: number) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(n);
}

const kgOrHourFormat = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
});

function formatQty(n: number) {
    return kgOrHourFormat.format(n);
}

/** ?date=YYYY-MM-DD yang valid; selain itu minggu berjalan. */
function parseWeekDate(value: string | undefined): string | undefined {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    return Number.isNaN(new Date(value).getTime()) ? undefined : value;
}

function weekLabel(start: Date, end: Date) {
    const opts: Intl.DateTimeFormatOptions = {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    };
    return `${start.toLocaleDateString('id-ID', opts)} – ${end.toLocaleDateString('id-ID', opts)}`;
}

export default async function PayrollPage({
    searchParams,
}: {
    searchParams: Promise<{ date?: string }>;
}) {
    const params = await searchParams;
    const date = parseWeekDate(params.date);
    const res = await getAllWeeklyPayroll(date);
    const rows = res.success && res.data ? res.data : [];
    const loadError = res.success
        ? null
        : 'Gagal memuat gaji mingguan. Muat ulang halaman.';
    // Fase 3: derive current picker date explicitly (was implicit from rows[0]).
    const baseDate = date ? new Date(date) : new Date();
    const weekStart = rows[0]?.weekStart ?? startOfWeek(baseDate).toISOString();
    const weekEnd = rows[0]?.weekEnd ?? endOfWeek(baseDate).toISOString();

    const incompleteEmployeeCount = rows.filter(
        (r) => (r.incompleteDays ?? 0) > 0,
    ).length;

    const totals = rows.reduce(
        (acc, r) => {
            acc.daysWorked += r.daysWorked;
            acc.totalActualHours += r.totalActualHours;
            acc.totalKgPaid += r.totalKgPaid;
            acc.totalKgUnpaid += r.totalKgUnpaid;
            acc.totalDailyEarnings += r.totalDailyEarnings;
            acc.totalOvertimeEarnings += r.totalOvertimeEarnings;
            acc.totalPieceEarnings += r.totalPieceEarnings;
            acc.totalEarnings += r.totalEarnings;
            acc.bpjsDeduction += r.bpjsDeduction;
            acc.netPay += r.netPay;
            return acc;
        },
        {
            daysWorked: 0,
            totalActualHours: 0,
            totalKgPaid: 0,
            totalKgUnpaid: 0,
            totalDailyEarnings: 0,
            totalOvertimeEarnings: 0,
            totalPieceEarnings: 0,
            totalEarnings: 0,
            bpjsDeduction: 0,
            netPay: 0,
        },
    );

    return (
        <div className="space-y-6">
            <PageHeader
                title="Gaji Mingguan"
                description={`Karyawan harian dan borongan. Harian dari absensi, borongan dari hasil produksi operator, BPJS dipotong di minggu terakhir bulan.${
                    weekStart && weekEnd
                        ? ` Periode ${weekLabel(new Date(weekStart), new Date(weekEnd))}.`
                        : ''
                }`}
                actions={
                    <>
                        <UrlWeekPicker currentDate={baseDate} />
                        {rows.length > 0 && (
                            <Button asChild size="sm" variant="outline" className="gap-1">
                                <a
                                    href={`/api/hrd/payroll/export${date ? `?date=${date}` : ''}`}
                                >
                                    <Download className="h-4 w-4" /> Unduh CSV
                                </a>
                            </Button>
                        )}
                        <Link
                            href="/hrd/payroll-monthly"
                            className="text-sm font-medium text-primary hover:underline"
                        >
                            Karyawan bulanan → Gaji Bulanan
                        </Link>
                    </>
                }
            />

            {loadError && (
                <p role="alert" className="text-sm text-destructive">
                    {loadError}
                </p>
            )}

            <IncompleteDaysSummaryNotice
                employeeCount={incompleteEmployeeCount}
            />

            <Card className="bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0 overflow-hidden">
                <CardHeader>
                    <CardTitle className="text-base">
                        Rekap karyawan aktif
                    </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-muted/40 text-left">
                                <tr>
                                    <th className="p-3">Kode</th>
                                    <th className="p-3">Nama</th>
                                    <th className="p-3">Skema</th>
                                    <th className="p-3 text-right">Hadir</th>
                                    <th className="p-3 text-right">Jam</th>
                                    <th className="p-3 text-right">
                                        Kg dibayar
                                    </th>
                                    <th className="p-3 text-right">
                                        Kg tidak dibayar
                                    </th>
                                    <th className="p-3 text-right">Upah harian</th>
                                    <th className="p-3 text-right">Lembur</th>
                                    <th className="p-3 text-right">Borongan</th>
                                    <th className="p-3 text-right">Bruto</th>
                                    <th className="p-3 text-right">BPJS</th>
                                    <th className="p-3 text-right">Netto</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 && (
                                    <tr>
                                        <td
                                            colSpan={13}
                                            className="p-6 text-center text-muted-foreground"
                                        >
                                            Tidak ada data
                                        </td>
                                    </tr>
                                )}
                                {rows.map((r) => (
                                    <tr key={r.employeeId} className="border-t">
                                        <td className="p-3 font-mono text-xs">
                                            {r.employeeCode}
                                        </td>
                                        <td className="p-3">
                                            {r.employeeName}
                                            <IncompleteDaysBadge
                                                days={r.incompleteDays}
                                            />
                                        </td>
                                        <td className="p-3">
                                            <span
                                                className={
                                                    r.payType === 'PIECE'
                                                        ? 'text-amber-600 font-medium'
                                                        : 'text-muted-foreground'
                                                }
                                            >
                                                {r.payType === 'PIECE'
                                                    ? 'Borongan'
                                                    : r.payType === 'MONTHLY'
                                                      ? 'Bulanan'
                                                      : 'Harian'}
                                            </span>
                                        </td>
                                        <td className="p-3 text-right">
                                            {r.daysWorked}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatQty(r.totalActualHours)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatQty(r.totalKgPaid)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {r.totalKgUnpaid > 0 ? (
                                                <span className="text-red-600">
                                                    {formatQty(r.totalKgUnpaid)}
                                                </span>
                                            ) : (
                                                0
                                            )}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(r.totalDailyEarnings)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(r.totalOvertimeEarnings)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(r.totalPieceEarnings)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(r.totalEarnings)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {r.bpjsDeduction > 0 ? (
                                                <span className="text-red-600">
                                                    -
                                                    {formatIdr(r.bpjsDeduction)}
                                                </span>
                                            ) : r.isBpjsWeek ? (
                                                <span className="text-muted-foreground">
                                                    —
                                                </span>
                                            ) : (
                                                <span className="text-muted-foreground text-xs">
                                                    bukan minggu akhir
                                                </span>
                                            )}
                                        </td>
                                        <td className="p-3 text-right font-semibold">
                                            {formatIdr(r.netPay)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                            {rows.length > 0 && (
                                <tfoot>
                                    <tr className="border-t-2 bg-muted/30 font-semibold">
                                        <td className="p-3" colSpan={3}>
                                            Total ({rows.length} karyawan)
                                        </td>
                                        <td className="p-3 text-right">
                                            {totals.daysWorked}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatQty(totals.totalActualHours)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatQty(totals.totalKgPaid)}
                                        </td>
                                        <td className="p-3 text-right">
                                            {totals.totalKgUnpaid > 0 ? (
                                                <span className="text-red-600">
                                                    {formatQty(totals.totalKgUnpaid)}
                                                </span>
                                            ) : (
                                                0
                                            )}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(
                                                totals.totalDailyEarnings,
                                            )}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(
                                                totals.totalOvertimeEarnings,
                                            )}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(
                                                totals.totalPieceEarnings,
                                            )}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(totals.totalEarnings)}
                                        </td>
                                        <td className="p-3 text-right text-red-600">
                                            {totals.bpjsDeduction > 0
                                                ? `-${formatIdr(totals.bpjsDeduction)}`
                                                : '—'}
                                        </td>
                                        <td className="p-3 text-right">
                                            {formatIdr(totals.netPay)}
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                    <p className="p-3 text-xs text-muted-foreground border-t">
                        Kg tidak dibayar = hasil produksi tanpa absensi hadir di
                        hari yang sama, atau tarif prosesnya belum diatur.
                        Potongan BPJS sebulan penuh hanya di minggu yang memuat
                        akhir bulan.{' '}
                        <Link href="/hrd/piece-rates" className="underline">
                            Atur tarif borongan
                        </Link>
                    </p>
                </CardContent>
            </Card>
        </div>
    );
}
