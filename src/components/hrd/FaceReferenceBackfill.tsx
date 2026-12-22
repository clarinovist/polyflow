'use client';

import { Loader2, ScanFace } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { BackfillOutcome } from './faceReferenceBackfillRunner';
import { useFaceReferenceBackfill } from './useFaceReferenceBackfill';

const PERCENT = 100;

function SummaryLines({ outcome }: { outcome: BackfillOutcome }) {
    const { report } = outcome;
    return (
        <div className="space-y-1 text-sm" role="status">
            {outcome.total === 0 ? (
                <p>Tidak ada selfie baru yang perlu diproses.</p>
            ) : (
                <>
                    <p className="font-medium">
                        {outcome.isCancelled ? 'Dihentikan. ' : 'Selesai. '}
                        {report.saved} wajah tersimpan sebagai referensi.
                    </p>
                    <ul className="list-disc pl-5 text-muted-foreground">
                        <li>
                            Ditolak karena tidak cocok dengan foto HRD atau
                            wajah lain karyawan itu:{' '}
                            {report.rejectedInconsistent}
                        </li>
                        <li>
                            Tanpa wajah atau lebih dari satu wajah:{' '}
                            {report.noFace}
                        </li>
                        <li>
                            Foto gagal dimuat/dianalisis: {report.failedPhotos}
                        </li>
                        <li>Sudah pernah tersimpan: {report.alreadySaved}</li>
                        <li>
                            Ditolak server (data tidak valid):{' '}
                            {report.rejectedInvalid}
                        </li>
                    </ul>
                </>
            )}
            {outcome.error ? (
                <p className="text-destructive" role="alert">
                    {outcome.error}
                </p>
            ) : null}
            {outcome.isPartial ? (
                <p className="text-muted-foreground">
                    Masih ada selfie lain yang belum diproses. Jalankan lagi
                    untuk melanjutkan.
                </p>
            ) : null}
        </div>
    );
}

export function FaceReferenceBackfill() {
    const { phase, progress, outcome, errorMessage, start, isRunning } =
        useFaceReferenceBackfill();
    const percent =
        progress.total > 0
            ? Math.round((progress.processed / progress.total) * PERCENT)
            : 0;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <ScanFace className="h-5 w-5" />
                    Bangun data wajah dari selfie lama
                </CardTitle>
                <CardDescription>
                    Memakai selfie absen yang sudah ada (maks 10 terbaru per
                    karyawan aktif) untuk membuat data wajah awal. Proses
                    dikerjakan server secara bertahap; jangan tutup halaman
                    sampai selesai. Selfie yang wajahnya tidak sesuai dengan
                    wajah lain milik karyawan itu otomatis dilewati, begitu juga
                    selfie yang tidak cocok dengan foto unggahan HRD. Data wajah
                    adalah data pribadi: beri tahu karyawan sebelum memakainya.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <Button type="button" onClick={start} disabled={isRunning}>
                    {isRunning ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : null}
                    {isRunning
                        ? 'Memproses...'
                        : 'Bangun data wajah dari selfie lama'}
                </Button>

                {isRunning ? (
                    <div className="space-y-2" role="status">
                        <Progress value={percent} />
                        <p className="text-sm text-muted-foreground">
                            {progress.total > 0
                                ? `${progress.processed} / ${progress.total} foto`
                                : 'Menyiapkan daftar foto...'}
                        </p>
                    </div>
                ) : null}

                {phase === 'done' && outcome ? (
                    <SummaryLines outcome={outcome} />
                ) : null}
                {phase === 'error' && errorMessage ? (
                    <p className="text-sm text-destructive" role="alert">
                        {errorMessage}
                    </p>
                ) : null}
            </CardContent>
        </Card>
    );
}
