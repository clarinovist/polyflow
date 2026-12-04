import { listProcessPieceRates } from '@/actions/hrd/piece-rates';
import { PieceRateTable } from '@/components/hrd/PieceRateTable';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';

export default async function PieceRatesPage() {
    const res = await listProcessPieceRates();
    const rows = res.success && res.data ? res.data : [];
    const loadError = res.success
        ? null
        : 'Gagal memuat tarif borongan. Muat ulang halaman.';

    return (
        <div className="space-y-6">
            <PageHeader
                title="Tarif Borongan"
                description="Tarif per kg untuk tiap jenis mesin. Dipakai untuk operator bergaji borongan."
            />

            <Card className="bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0">
                <CardContent className="pt-6">
                    {loadError ? (
                        <p role="alert" className="text-sm text-destructive">
                            {loadError}
                        </p>
                    ) : (
                        <PieceRateTable initialRows={rows} />
                    )}
                    <p className="text-xs text-muted-foreground mt-4">
                        Tarif 0 berarti tidak aktif. Hasil produksi tanpa tarif
                        aktif tetap tercatat, tetapi tidak dibayar dan muncul
                        sebagai kg tidak dibayar di Gaji Mingguan.
                    </p>
                </CardContent>
            </Card>
        </div>
    );
}
