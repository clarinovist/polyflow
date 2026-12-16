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
                    <p className="text-xs text-muted-foreground mt-2">
                        Bertingkat: isi batas kg dan tarif di atas batas
                        bersama. Dalam satu hari kerja operator, kg sampai batas
                        dibayar tarif per kg, kelebihannya dibayar tarif di atas
                        batas. Tepat di batas memakai tarif bawah. Contoh: batas
                        300 kg, tarif Rp 100, tarif di atas batas Rp 150; 330 kg
                        dibayar 300 x 100 + 30 x 150 = Rp 34.500. Kosongkan
                        keduanya untuk tarif flat. Berlaku untuk hasil yang
                        dicatat, diubah, atau dibatalkan setelah tarif disimpan;
                        hasil lama belum dihitung ulang.
                    </p>
                </CardContent>
            </Card>
        </div>
    );
}
