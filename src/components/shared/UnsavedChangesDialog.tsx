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

interface UnsavedChangesDialogProps {
    /** Pesan dari useUnsavedChanges; null = dialog tertutup. */
    prompt: string | null;
    onCancel: () => void;
    onConfirm: () => void;
}

/** Dialog konfirmasi untuk useUnsavedChanges. */
export function UnsavedChangesDialog({
    prompt,
    onCancel,
    onConfirm,
}: UnsavedChangesDialogProps) {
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
                        Perubahan belum disimpan
                    </AlertDialogTitle>
                    <AlertDialogDescription>{prompt}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel onClick={onCancel}>
                        Kembali ke halaman
                    </AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm}>
                        Buang perubahan
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
