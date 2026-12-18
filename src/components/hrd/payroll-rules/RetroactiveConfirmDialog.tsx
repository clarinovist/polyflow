'use client';

import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export interface RetroactivePrompt {
    /** Satu baris dampak per bagian aturan yang berubah. */
    lines: string[];
    /** true bila hari awal minggu gajian berubah. */
    isWeekStartChanged: boolean;
}

interface RetroactiveConfirmDialogProps {
    /** null = dialog tertutup. */
    prompt: RetroactivePrompt | null;
    onCancel: () => void;
    onConfirm: () => void;
}

const WEEK_START_CHECK_NOTE =
    'Periksa minggu peralihan secara manual setelah disimpan.';

/** Konfirmasi sebelum menyimpan aturan yang ikut menghitung ulang minggu yang sudah dibayar. */
export function RetroactiveConfirmDialog({
    prompt,
    onCancel,
    onConfirm,
}: RetroactiveConfirmDialogProps) {
    return (
        <AlertDialog
            open={prompt !== null}
            onOpenChange={(open) => {
                if (!open) onCancel();
            }}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Perubahan ini berlaku mundur
                    </AlertDialogTitle>
                    <AlertDialogDescription asChild>
                        <div className="space-y-3 text-left">
                            <p>
                                Aturan baru ikut dipakai untuk minggu yang sudah
                                lewat:
                            </p>
                            <ul
                                aria-label="Dampak perubahan"
                                className="list-disc space-y-1 pl-5"
                            >
                                {prompt?.lines.map((line) => (
                                    <li key={line}>{line}</li>
                                ))}
                            </ul>
                            {prompt?.isWeekStartChanged && (
                                <p className="font-medium">
                                    {WEEK_START_CHECK_NOTE}
                                </p>
                            )}
                        </div>
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel onClick={onCancel}>
                        Batal
                    </AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm}>
                        Simpan & hitung ulang
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
