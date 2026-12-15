import {
    requireEmployeeSession,
    getCurrentEmployeeFull,
} from '@/lib/auth/employee-session';
import { redirect } from 'next/navigation';
import {
    getMyWeeklyPayroll,
    getMyProductions,
    getMyAttendanceMonth,
    getMyLoansAndBpjs,
} from '@/actions/employee/self';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import Link from 'next/link';
import { Wallet, Factory, Calendar, AlertTriangle } from 'lucide-react';
import { describeTenure } from '@/lib/hrd/employee-tenure';
import { formatQuantity } from '@/lib/utils/utils';
import { MyLogoutButton } from '@/components/employee/MyNav';

const SECTION_HEADING_CLASS =
    'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

function fmtIdr(n: number) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(n);
}

type WeeklyRes = Awaited<ReturnType<typeof getMyWeeklyPayroll>>;
type ProdRes = Awaited<ReturnType<typeof getMyProductions>>;
type AttRes = Awaited<ReturnType<typeof getMyAttendanceMonth>>;
type LoanRes = Awaited<ReturnType<typeof getMyLoansAndBpjs>>;
type WeeklyData = NonNullable<WeeklyRes['data']>;
type ProdRow = NonNullable<ProdRes['data']>[number];
type AttRow = NonNullable<AttRes['data']>[number];
type FinanceData = NonNullable<LoanRes['data']>;

export default async function MyHomePage() {
    const session = await requireEmployeeSession().catch(() => null);
    if (!session) redirect('/my/login');

    const empFull = await getCurrentEmployeeFull().catch(() => null);
    const [weeklyRes, prodRes, attRes, loanRes] = await Promise.all([
        getMyWeeklyPayroll().catch(
            (): WeeklyRes => ({ success: false, error: 'Gagal' }),
        ),
        getMyProductions().catch(
            (): ProdRes => ({ success: false, error: 'Gagal' }),
        ),
        getMyAttendanceMonth(
            new Date().getFullYear(),
            new Date().getMonth() + 1,
        ).catch((): AttRes => ({ success: false, error: 'Gagal' })),
        getMyLoansAndBpjs().catch(
            (): LoanRes => ({ success: false, error: 'Gagal' }),
        ),
    ]);

    const weekly: WeeklyData | null = weeklyRes.data ?? null;
    const prods: ProdRow[] = prodRes.data ?? [];
    const atts: AttRow[] = attRes.data ?? [];
    const finance: FinanceData | null = loanRes.data ?? null;
    const activeLoans = (finance?.loans ?? []).filter(
        (loan) => loan.status === 'ACTIVE',
    );

    const todayStr = new Date().toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
    });

    const tenure = empFull ? describeTenure(empFull) : null;
    const totalKgWeek = weekly?.totalKgPaid ?? 0;
    const hadirBulanIni = atts.filter((r) => r.status === 'PRESENT').length;

    return (
        <div className="space-y-4">
            <section className="rounded-2xl border bg-card p-4 shadow-sm">
                <div className="text-xs text-muted-foreground">{todayStr}</div>
                <h1 className="mt-1 text-base font-semibold">
                    Halo, {session.name} 👋
                </h1>
                <div className="mt-1 text-xs text-muted-foreground">
                    Performa &amp; gaji kamu update real-time dari kiosk.
                </div>
                {tenure?.duration && (
                    <div className="mt-1 text-xs text-muted-foreground">
                        {`Lama kerja: ${tenure.duration} (sejak ${tenure.joinedOn})`}
                    </div>
                )}
                {weekly && (
                    <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-xl bg-muted/50 p-3">
                            <div className={SECTION_HEADING_CLASS}>
                                Estimasi Minggu Ini
                            </div>
                            <div className="mt-1 font-mono text-lg font-black tabular-nums">
                                {fmtIdr(
                                    weekly.netPay ?? weekly.totalEarnings ?? 0,
                                )}
                            </div>
                            <div className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                                {weekly.daysWorked ?? 0} hari • {totalKgWeek} Kg
                            </div>
                        </div>
                        <div className="rounded-xl bg-muted/50 p-3">
                            <div className={SECTION_HEADING_CLASS}>
                                Kehadiran Bulan
                            </div>
                            <div className="mt-1 font-mono text-lg font-black tabular-nums">
                                {hadirBulanIni} hari
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                                {empFull?.payType ?? ''} • {empFull?.role ?? ''}
                            </div>
                        </div>
                    </div>
                )}
            </section>

            {!empFull?.phone && (
                <div className="flex gap-2 rounded-2xl border border-kiosk-warn bg-kiosk-warn-soft p-3 text-xs text-kiosk-warn-ink">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    No HP belum diisi. Hubungi HRD supaya bisa login pakai No
                    HP.
                </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Link href="/my/gaji">
                    <Card className="h-full rounded-2xl transition-shadow hover:shadow-md">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-sm flex items-center gap-2">
                                <Wallet className="h-4 w-4" /> Gaji Saya
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="text-xs text-muted-foreground">
                                Estimasi, potongan BPJS, kasbon, slip.
                            </div>
                            {weekly && (
                                <div className="mt-2 font-mono text-sm font-bold tabular-nums">
                                    {fmtIdr(
                                        weekly.netPay ??
                                            weekly.totalEarnings ??
                                            0,
                                    )}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </Link>
                <Link href="/my/produksi">
                    <Card className="h-full rounded-2xl transition-shadow hover:shadow-md">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-sm flex items-center gap-2">
                                <Factory className="h-4 w-4" /> Hasil Saya
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="text-xs text-muted-foreground">
                                Output borongan &amp; harian.
                            </div>
                            <div className="mt-2 font-mono text-sm font-bold tabular-nums">
                                {prods.length} laporan (30 hari)
                            </div>
                        </CardContent>
                    </Card>
                </Link>
                <Link href="/my/absensi">
                    <Card className="h-full rounded-2xl transition-shadow hover:shadow-md">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-sm flex items-center gap-2">
                                <Calendar className="h-4 w-4" /> Absensi
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="text-xs text-muted-foreground">
                                Hadir, izin, alfa bulan ini.
                            </div>
                            <div className="mt-2 font-mono text-sm font-bold tabular-nums">
                                {hadirBulanIni} hari hadir
                            </div>
                        </CardContent>
                    </Card>
                </Link>
            </div>

            <div className="space-y-2">
                <h2 className={SECTION_HEADING_CLASS}>
                    Produksi Terbaru (My Input → Gaji)
                </h2>
                {prods.length === 0 ? (
                    <Card className="rounded-2xl">
                        <CardContent className="py-6 text-xs text-muted-foreground text-center">
                            Belum ada input 30 hari terakhir. Yuk input di kiosk
                            — gaji naik tiap input.
                        </CardContent>
                    </Card>
                ) : (
                    <div className="space-y-2">
                        {prods.slice(0, 5).map((p) => (
                            <Card key={p.id} className="rounded-2xl py-0">
                                <CardContent className="p-3 flex justify-between items-center">
                                    <div>
                                        <div className="text-xs font-semibold">
                                            {p.productName}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {p.orderNumber} • {p.machineName} •{' '}
                                            {new Date(
                                                p.startTime,
                                            ).toLocaleDateString('id-ID')}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className="font-mono text-xs font-bold tabular-nums">
                                            {formatQuantity(p.quantity)} Kg
                                        </div>
                                        {p.pieceEarnings != null && (
                                            <div className="font-mono text-xs tabular-nums text-kiosk-go-ink">
                                                {fmtIdr(p.pieceEarnings)}
                                            </div>
                                        )}
                                    </div>
                                </CardContent>
                            </Card>
                        ))}
                        <Link
                            href="/my/produksi"
                            className="inline-block py-2 text-xs font-semibold text-brand-teal dark:text-brand-teal-light"
                        >
                            Lihat semua →
                        </Link>
                    </div>
                )}
            </div>

            {finance && (
                <div className="grid grid-cols-2 gap-3">
                    <Card className="rounded-2xl">
                        <CardHeader className="pb-2">
                            <CardTitle className={SECTION_HEADING_CLASS}>
                                Sisa Kasbon
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            {activeLoans.length > 0 ? (
                                <div className="space-y-1">
                                    {activeLoans.slice(0, 2).map((l) => (
                                        <div
                                            key={l.id}
                                            className="flex justify-between text-xs"
                                        >
                                            <span>{l.loanNumber}</span>
                                            <span className="font-mono font-bold tabular-nums">
                                                {fmtIdr(l.remaining)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-xs text-muted-foreground">
                                    Tidak ada kasbon aktif.
                                </div>
                            )}
                        </CardContent>
                    </Card>
                    <Card className="rounded-2xl">
                        <CardHeader className="pb-2">
                            <CardTitle className={SECTION_HEADING_CLASS}>
                                BPJS &amp; Rekening
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="text-xs space-y-1">
                            <div>
                                Peserta:{' '}
                                {finance.bpjs?.participant ? 'Ya' : 'Tidak'}
                            </div>
                            {finance.bpjs?.deduction ? (
                                <div>
                                    Potongan:{' '}
                                    <span className="font-mono tabular-nums">
                                        {fmtIdr(finance.bpjs.deduction)}
                                    </span>
                                </div>
                            ) : null}
                            {finance.salary?.bankName && (
                                <div>
                                    {finance.salary.bankName} •{' '}
                                    {finance.salary.bankNo}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}

            <div className="lg:hidden">
                <MyLogoutButton className="min-h-14 w-full justify-center rounded-xl border bg-card px-4 text-sm font-semibold text-foreground" />
            </div>
        </div>
    );
}
