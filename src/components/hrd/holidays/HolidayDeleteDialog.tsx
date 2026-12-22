'use client';

import { useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteCompanyHoliday } from '@/actions/hrd/company-holidays';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import type { CompanyHolidayView } from '@/services/hrd/company-holiday-service';
import {
    PAST_DATE_NOTE,
    formatHolidayDate,
    isPastDate,
} from './holiday-labels';

const DELETE_FAILED = 'Gagal menghapus libur. Coba lagi.';

interface Props {
    holiday: CompanyHolidayView;
    today: string;
    onClose: () => void;
    onDeleted: () => void;
}

function useDeleteHoliday(holidayId: string, onDeleted: () => void) {
    const [pending, startTransition] = useTransition();
    const confirm = () => {
        startTransition(async () => {
            try {
                const res = await deleteCompanyHoliday(holidayId);
                if (!res.success) {
                    toast.error(res.error ?? DELETE_FAILED);
                    return;
                }
                toast.success('Libur dihapus');
                onDeleted();
            } catch {
                toast.error(DELETE_FAILED);
            }
        });
    };
    return { pending, confirm };
}

export function HolidayDeleteDialog({
    holiday,
    today,
    onClose,
    onDeleted,
}: Props) {
    const { pending, confirm } = useDeleteHoliday(holiday.id, onDeleted);

    return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Hapus libur ini?</DialogTitle>
                    <DialogDescription>
                        {`${holiday.name}, ${formatHolidayDate(holiday.date)}, ${holiday.employees.length} karyawan.`}
                    </DialogDescription>
                </DialogHeader>
                {isPastDate(holiday.date, today) && (
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                        {PAST_DATE_NOTE}
                    </p>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Kembali
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={confirm}
                        disabled={pending}
                    >
                        {pending && (
                            <Loader2
                                className="h-4 w-4 mr-2 animate-spin"
                                aria-hidden="true"
                            />
                        )}
                        Ya, hapus
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
