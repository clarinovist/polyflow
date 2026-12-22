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
import { useLastPresent } from './useLastPresent';

export interface DeleteTarget {
    employeeName: string;
    photoId: string;
}

interface Props {
    target: DeleteTarget | null;
    onClose: () => void;
    onConfirm: (target: DeleteTarget) => void;
}

export function FaceDeleteDialog({ target, onClose, onConfirm }: Props) {
    const shown = useLastPresent(target);
    return (
        <AlertDialog
            open={target !== null}
            onOpenChange={(isOpen) => !isOpen && onClose()}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Hapus foto wajah {shown?.employeeName}?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        Foto HRD ini dihapus permanen. Selfie absen tidak ikut
                        terhapus.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Batal</AlertDialogCancel>
                    <AlertDialogAction
                        onClick={() => target && onConfirm(target)}
                    >
                        Hapus
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
