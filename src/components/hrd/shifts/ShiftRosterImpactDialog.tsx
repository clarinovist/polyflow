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
import type { ShiftRosterPreview } from '@/services/hrd/shift-roster-service';
import { describeImpact } from './shift-roster-format';

/** Baris yang ditampilkan sebelum diringkas menjadi "dan N lainnya". */
export const MAX_IMPACT_ROWS = 10;

interface ShiftRosterImpactDialogProps {
    /** null = dialog tertutup. */
    preview: ShiftRosterPreview | null;
    /** Teks periode untuk judul, mis. "1–7 Jan". */
    periodLabel: string;
    onCancel: () => void;
    onConfirm: () => void;
}

function summarize(preview: ShiftRosterPreview): string {
    const parts: string[] = [];
    if (preview.removedCount > 0) {
        parts.push(`${preview.removedCount} jadwal periode lain dihapus`);
    }
    if (preview.shortenedCount > 0) {
        parts.push(`${preview.shortenedCount} dimulai ulang setelah periode`);
    }
    if (preview.hiddenCount > 0) {
        parts.push(
            `${preview.hiddenCount} jadwal periode ini dihapus karena shift atau karyawannya nonaktif`,
        );
    }
    return parts.join(', ');
}

/** Konfirmasi sebelum simpan bila ada jadwal yang ikut berubah tetapi tidak terlihat di papan. */
export function ShiftRosterImpactDialog({
    preview,
    periodLabel,
    onCancel,
    onConfirm,
}: ShiftRosterImpactDialogProps) {
    const impacts = preview?.impacts ?? [];
    const shown = impacts.slice(0, MAX_IMPACT_ROWS);
    const hiddenRows = impacts.length - shown.length;

    return (
        <AlertDialog
            open={preview !== null}
            onOpenChange={(open) => {
                if (!open) onCancel();
            }}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Simpan jadwal {periodLabel}?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        Selain yang Anda atur di papan, penyimpanan ini juga
                        mengubah jadwal lain yang tidak terlihat di papan:{' '}
                        {preview ? summarize(preview) : ''}.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                    {shown.map((impact, index) => (
                        <li
                            key={`${impact.employeeId}-${impact.from}-${index}`}
                        >
                            <span className="font-medium">
                                {impact.employeeName}
                            </span>
                            : {describeImpact(impact)}
                        </li>
                    ))}
                    {hiddenRows > 0 && (
                        <li className="text-muted-foreground">
                            dan {hiddenRows} lainnya
                        </li>
                    )}
                </ul>
                <AlertDialogFooter>
                    <AlertDialogCancel onClick={onCancel}>
                        Batal
                    </AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm}>
                        Tetap simpan
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
