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
import { describeReason } from './faceEnrollmentMessages';
import type { ConfirmRequest } from './useConfirmRequest';
import { useLastPresent } from './useLastPresent';

interface Props {
    request: ConfirmRequest | null;
    onSettle: (isConfirmed: boolean) => void;
}

export function FaceConfirmDialog({ request, onSettle }: Props) {
    const shown = useLastPresent(request);
    return (
        <AlertDialog
            open={request !== null}
            onOpenChange={(isOpen) => !isOpen && onSettle(false)}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Simpan foto ini untuk {shown?.employeeName}?
                    </AlertDialogTitle>
                    <AlertDialogDescription asChild>
                        <div className="space-y-2">
                            <p>
                                Periksa berkas {shown?.fileName}. Mungkin
                                karyawan yang dipilih salah.
                            </p>
                            <ul className="list-disc pl-5 text-left">
                                {shown?.reasons.map((reason) => (
                                    <li key={reason.code}>
                                        {describeReason(reason)}
                                    </li>
                                ))}
                            </ul>
                            <p className="font-medium text-destructive">
                                Bila tetap disimpan, data selfie yang tidak
                                cocok akan dibuang.
                            </p>
                        </div>
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Batal</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onSettle(true)}>
                        Tetap simpan
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
