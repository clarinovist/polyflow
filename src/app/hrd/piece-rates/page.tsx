import { listProcessPieceRates } from '@/actions/hrd/piece-rates';
import { PieceRateTable } from '@/components/hrd/PieceRateTable';
import { PieceRecalculationCard } from '@/components/hrd/PieceRecalculationCard';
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
                        Bertingkat: isi batas kg per hari dan tarif mulai batas
                        bersama. Total kg operator dalam satu hari menentukan
                        satu tarif untuk semua kg: di bawah batas memakai tarif
                        di bawah batas, sama dengan atau di atas batas memakai
                        tarif mulai batas. Contoh batas 300 kg, tarif Rp 400 dan
                        Rp 500: 299 kg x 400 = Rp 119.600; 300 kg x 500 = Rp
                        150.000; 330 kg x 500 = Rp 165.000. Tanpa batas,
                        kosongkan batas dan tarif mulai batas: semua kg dibayar
                        tarif di bawah batas. Tarif berlaku untuk hasil yang
                        dicatat, diubah, atau dibatalkan setelah disimpan; hasil
                        lama tidak berubah sendiri, pakai Hitung ulang.
                    </p>
                </CardContent>
            </Card>

            {!loadError && (
                <Card className="bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0">
                    <CardContent className="pt-6">
                        <PieceRecalculationCard />
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
