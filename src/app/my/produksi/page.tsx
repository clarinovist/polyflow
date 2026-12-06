import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { redirect } from 'next/navigation';
import { getMyProductions, getMyWeeklyPayroll } from '@/actions/employee/self';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatQuantity } from '@/lib/utils/utils';

const SECTION_HEADING_CLASS =
    'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

function fmtIdr(n: number) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(n);
}

type ProdRes = Awaited<ReturnType<typeof getMyProductions>>;
type WeeklyRes = Awaited<ReturnType<typeof getMyWeeklyPayroll>>;
type ProdRow = NonNullable<ProdRes['data']>[number];
type WeeklyData = NonNullable<WeeklyRes['data']>;

export default async function MyProduksiPage({
    searchParams,
}: {
    searchParams: Promise<{ from?: string; to?: string }>;
}) {
    const session = await requireEmployeeSession().catch(() => null);
    if (!session) redirect('/my/login');

    const sp = await searchParams;
    const [prodRes, weeklyRes] = await Promise.all([
        getMyProductions(sp.from, sp.to).catch(
            (): ProdRes => ({ success: false, error: 'Gagal' }),
        ),
        getMyWeeklyPayroll().catch(
            (): WeeklyRes => ({ success: false, error: 'Gagal' }),
        ),
    ]);

    const prods: ProdRow[] = prodRes.data ?? [];
    const weekly: WeeklyData | null = weeklyRes.data ?? null;

    const totalKg = prods.reduce((s, p) => s + (p.quantity ?? 0), 0);
    const totalRp = prods.reduce((s, p) => s + (p.pieceEarnings ?? 0), 0);

    return (
        <div className="space-y-4">
            <h1 className="sr-only">Hasil Produksi Saya</h1>
            <p className="text-xs text-muted-foreground">30 hari terakhir</p>

            <div className="grid grid-cols-3 gap-2">
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Total Laporan
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums">
                            {prods.length}
                        </div>
                    </CardContent>
                </Card>
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Total Kg
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums">
                            {totalKg.toFixed(1)}
                        </div>
                    </CardContent>
                </Card>
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Borongan
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums text-kiosk-go-ink">
                            {fmtIdr(totalRp)}
                        </div>
                    </CardContent>
                </Card>
            </div>

            {weekly && (
                <Card className="rounded-2xl border-kiosk-info/30 bg-kiosk-info-soft">
                    <CardContent className="flex justify-between p-3 text-xs">
                        <span>
                            Progress minggu ini: {weekly.daysWorked ?? 0} hari •{' '}
                            {weekly.totalKgPaid ?? 0} Kg
                        </span>
                        <span className="font-mono font-bold tabular-nums">
                            {fmtIdr(weekly.totalPieceEarnings ?? 0)}
                        </span>
                    </CardContent>
                </Card>
            )}

            <Card className="rounded-2xl">
                <CardHeader className="pb-2">
                    <CardTitle className={SECTION_HEADING_CLASS}>
                        Riwayat Input (My Input = My Gaji)
                    </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    {prods.length === 0 ? (
                        <div className="py-8 text-center text-xs text-muted-foreground">
                            Belum ada produksi. Input di kiosk supaya gaji
                            terhitung.
                        </div>
                    ) : (
                        <div className="divide-y">
                            {prods.map((p) => (
                                <div
                                    key={p.id}
                                    className="p-3 flex justify-between items-center"
                                >
                                    <div className="min-w-0">
                                        <div className="text-xs font-semibold truncate">
                                            {p.productName}
                                        </div>
                                        <div className="text-xs text-muted-foreground truncate">
                                            {p.orderNumber} • {p.machineName}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {new Date(
                                                p.startTime,
                                            ).toLocaleString('id-ID')}
                                        </div>
                                    </div>
                                    <div className="text-right ml-3 shrink-0">
                                        <div className="font-mono text-xs font-bold tabular-nums">
                                            {formatQuantity(p.quantity)} Kg
                                        </div>
                                        {p.pieceEarnings != null && (
                                            <div className="font-mono text-xs tabular-nums text-kiosk-go-ink">
                                                {fmtIdr(p.pieceEarnings)}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>

            <div className="rounded-2xl bg-muted/40 p-3 text-xs text-muted-foreground">
                💡 Tips: Setiap input produksi di kiosk akan langsung menambah
                estimasi gaji minggu ini. Pastikan operator &amp; helper terisi
                benar supaya upah terbagi sesuai.
            </div>
        </div>
    );
}
