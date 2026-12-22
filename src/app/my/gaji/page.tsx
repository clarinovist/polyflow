import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { redirect } from 'next/navigation';
import {
    getMyWeeklyPayroll,
    getMyPayslips,
    getMyLoansAndBpjs,
} from '@/actions/employee/self';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    formatSignedIdr,
    formatWeekDate,
} from '@/components/hrd/payslipFormat';
import { describeAttendanceBonusShortfall } from '@/services/hrd/weekly-payroll-policy';

const SECTION_HEADING_CLASS =
    'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

function fmtIdr(n: number) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(n);
}
function fmtDate(d: string | Date | number) {
    return new Date(d).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

type WeeklyRes = Awaited<ReturnType<typeof getMyWeeklyPayroll>>;
type PayslipsRes = Awaited<ReturnType<typeof getMyPayslips>>;
type FinanceRes = Awaited<ReturnType<typeof getMyLoansAndBpjs>>;
type WeeklyData = NonNullable<WeeklyRes['data']>;
type PayslipRow = NonNullable<PayslipsRes['data']>[number];
type FinanceData = NonNullable<FinanceRes['data']>;

export default async function MyGajiPage({
    searchParams,
}: {
    searchParams: Promise<{ week?: string }>;
}) {
    const session = await requireEmployeeSession().catch(() => null);
    if (!session) redirect('/my/login');

    const sp = await searchParams;
    const [weeklyRes, payslipsRes, financeRes] = await Promise.all([
        getMyWeeklyPayroll(sp.week).catch(
            (): WeeklyRes => ({ success: false, error: 'Gagal' }),
        ),
        getMyPayslips().catch(
            (): PayslipsRes => ({ success: false, error: 'Gagal' }),
        ),
        getMyLoansAndBpjs().catch(
            (): FinanceRes => ({ success: false, error: 'Gagal' }),
        ),
    ]);

    const weekly: WeeklyData | null = weeklyRes.data ?? null;
    const payslips: PayslipRow[] = payslipsRes.data ?? [];
    const finance: FinanceData | null = financeRes.data ?? null;
    const activeLoans = (finance?.loans ?? []).filter(
        (loan) => loan.status === 'ACTIVE',
    );
    const bonusNote = weekly
        ? describeAttendanceBonusShortfall(weekly.attendanceBonusStatus)
        : null;

    return (
        <div className="space-y-4">
            <h1 className="sr-only">Gaji Saya</h1>

            {weekly ? (
                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className={SECTION_HEADING_CLASS}>
                            Estimasi Minggu Ini (
                            {weekly.weekStart
                                ? formatWeekDate(weekly.weekStart)
                                : ''}{' '}
                            -{' '}
                            {weekly.weekEnd
                                ? formatWeekDate(weekly.weekEnd)
                                : ''}
                            )
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-xl bg-muted/40 p-2">
                                <div className="text-muted-foreground">
                                    Hari Kerja
                                </div>
                                <div className="font-mono text-sm font-bold tabular-nums">
                                    {weekly.daysWorked ?? 0}
                                </div>
                            </div>
                            <div className="rounded-xl bg-muted/40 p-2">
                                <div className="text-muted-foreground">
                                    Jam Kerja
                                </div>
                                <div className="font-mono text-sm font-bold tabular-nums">
                                    {(weekly.totalActualHours ?? 0).toFixed(1)}{' '}
                                    j
                                </div>
                            </div>
                            <div className="rounded-xl bg-muted/40 p-2">
                                <div className="text-muted-foreground">
                                    Kg Dibayar
                                </div>
                                <div className="font-mono text-sm font-bold tabular-nums">
                                    {weekly.totalKgPaid ?? 0}
                                </div>
                            </div>
                            <div className="rounded-xl bg-muted/40 p-2">
                                <div className="text-muted-foreground">
                                    Kg Exception
                                </div>
                                <div className="font-mono text-sm font-bold tabular-nums">
                                    {weekly.totalKgUnpaid ?? 0}
                                </div>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                            <div className="rounded-xl border p-2">
                                <div>Harian</div>
                                <div className="font-mono font-bold tabular-nums">
                                    {fmtIdr(weekly.totalDailyEarnings ?? 0)}
                                </div>
                            </div>
                            <div className="rounded-xl border p-2">
                                <div>Lembur</div>
                                <div className="font-mono font-bold tabular-nums">
                                    {fmtIdr(weekly.totalOvertimeEarnings ?? 0)}
                                </div>
                            </div>
                            <div className="rounded-xl border p-2">
                                <div>Borongan</div>
                                <div className="font-mono font-bold tabular-nums">
                                    {fmtIdr(weekly.totalPieceEarnings ?? 0)}
                                </div>
                            </div>
                            {weekly.totalKgUnpaid > 0 && (
                                <div className="rounded-xl border border-kiosk-stop-soft bg-kiosk-stop-soft p-2 text-kiosk-stop-ink">
                                    <div>Potensi Minus</div>
                                    <div className="font-mono font-bold tabular-nums">
                                        {weekly.totalKgUnpaid} Kg tidak dibayar
                                        (exception)
                                    </div>
                                </div>
                            )}
                        </div>
                        {weekly.totalHolidayPay > 0 && (
                            <div className="text-xs text-muted-foreground">
                                Libur dibayar: {fmtIdr(weekly.totalHolidayPay)}{' '}
                                (sudah termasuk di Harian)
                            </div>
                        )}
                        {weekly.attendanceBonus > 0 && (
                            <div className="text-xs">
                                Premi hadir minggu ini: +
                                {fmtIdr(weekly.attendanceBonus)}
                            </div>
                        )}
                        {bonusNote && (
                            <div className="text-xs text-muted-foreground">
                                Premi hadir: {bonusNote}
                            </div>
                        )}
                        {weekly.roundingAdjustment !== 0 && (
                            <div className="text-xs text-muted-foreground">
                                Pembulatan:{' '}
                                {formatSignedIdr(weekly.roundingAdjustment)}
                            </div>
                        )}
                        {weekly.bpjsDeduction > 0 && (
                            <div className="text-xs text-kiosk-stop-ink">
                                Potongan BPJS minggu ini: -
                                {fmtIdr(weekly.bpjsDeduction)}
                            </div>
                        )}
                        {weekly.loanDeduction > 0 && (
                            <div className="text-xs text-kiosk-stop-ink">
                                Potongan kasbon minggu ini: -
                                {fmtIdr(weekly.loanDeduction)}
                            </div>
                        )}
                        <div className="flex justify-between items-center rounded-xl bg-kiosk-go-soft p-3 text-kiosk-go-ink">
                            <div className="text-xs">Bersih Estimasi</div>
                            <div className="font-mono font-black text-lg tabular-nums">
                                {fmtIdr(
                                    weekly.netPay ?? weekly.totalEarnings ?? 0,
                                )}
                            </div>
                        </div>
                        <div className="text-xs text-muted-foreground">
                            Estimasi real-time berdasarkan absensi &amp;
                            produksi yang sudah diinput. Final sesuai payroll
                            HRD.
                        </div>
                    </CardContent>
                </Card>
            ) : (
                <Card className="rounded-2xl">
                    <CardContent className="py-8 text-xs text-muted-foreground text-center">
                        Gagal memuat estimasi minggu ini.
                    </CardContent>
                </Card>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className={SECTION_HEADING_CLASS}>
                            Kasbon Aktif
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs space-y-1">
                        {activeLoans.length > 0 ? (
                            activeLoans.map((l) => (
                                <div
                                    key={l.id}
                                    className="flex justify-between border-b py-1.5 last:border-0"
                                >
                                    <span>
                                        {l.loanNumber} •{' '}
                                        {l.type === 'INSTALLMENT'
                                            ? 'Cicilan'
                                            : 'Lunas bulan depan'}
                                    </span>
                                    <span className="font-mono font-bold tabular-nums">
                                        {fmtIdr(l.remaining)} sisa
                                    </span>
                                </div>
                            ))
                        ) : (
                            <div className="text-muted-foreground">
                                Tidak ada kasbon aktif.
                            </div>
                        )}
                    </CardContent>
                </Card>
                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className={SECTION_HEADING_CLASS}>
                            Potongan BPJS
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs space-y-1">
                        <div>
                            Peserta:{' '}
                            {finance?.bpjs?.participant ? 'Ya' : 'Tidak'}
                        </div>
                        <div>
                            Potongan Karyawan:{' '}
                            <span className="font-mono tabular-nums">
                                {fmtIdr(finance?.bpjs?.deduction ?? 0)}
                            </span>
                        </div>
                        {finance?.bpjs?.kesNo && (
                            <div>No Kes: {finance.bpjs.kesNo}</div>
                        )}
                        {finance?.bpjs?.ketNo && (
                            <div>No Ket: {finance.bpjs.ketNo}</div>
                        )}
                    </CardContent>
                </Card>
            </div>

            <div className="space-y-2">
                <h2 className={SECTION_HEADING_CLASS}>Slip Bulanan</h2>
                {payslips.length === 0 ? (
                    <Card className="rounded-2xl">
                        <CardContent className="py-6 text-xs text-muted-foreground text-center">
                            Belum ada slip bulanan.
                        </CardContent>
                    </Card>
                ) : (
                    <div className="space-y-2">
                        {payslips.slice(0, 10).map((p) => (
                            <Card key={p.id} className="rounded-2xl py-0">
                                <CardContent className="p-3 flex justify-between">
                                    <div>
                                        <div className="text-xs font-semibold">
                                            {p.payrollPeriod
                                                ? `${p.payrollPeriod.month}/${p.payrollPeriod.year}`
                                                : p.id}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {p.status} • {fmtDate(p.createdAt)}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className="font-mono text-xs font-bold tabular-nums">
                                            {fmtIdr(Number(p.netPay ?? 0))}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            Bersih
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
