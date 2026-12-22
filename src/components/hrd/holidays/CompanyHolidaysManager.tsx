'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { CompanyHolidayView } from '@/services/hrd/company-holiday-service';
import { HolidayDeleteDialog } from './HolidayDeleteDialog';
import { HolidayFormDialog } from './HolidayFormDialog';
import { HolidayList } from './HolidayList';
import type { PickerEmployee } from './holiday-labels';

export type HolidayRow = CompanyHolidayView;

interface Props {
    holidays: ReadonlyArray<HolidayRow>;
    employees: ReadonlyArray<PickerEmployee>;
    today: string;
    canEdit: boolean;
}

type ActiveDialog =
    | { kind: 'form'; holiday: HolidayRow | null }
    | { kind: 'delete'; holiday: HolidayRow }
    | null;

function HolidayNotes() {
    return (
        <Alert>
            <AlertDescription>
                <p>
                    Karyawan yang tetap absen masuk di tanggal libur dibayar
                    upah kerja biasa.
                </p>
                <p>
                    Pilihan apakah libur tetap dihitung untuk premi hadir ada di{' '}
                    <Link
                        href="/hrd/payroll/rules"
                        className="font-medium underline"
                    >
                        Aturan Gaji Mingguan
                    </Link>
                    .
                </p>
            </AlertDescription>
        </Alert>
    );
}

function ActiveDialogView({
    dialog,
    employees,
    today,
    onClose,
    onDone,
}: {
    dialog: NonNullable<ActiveDialog>;
    employees: Props['employees'];
    today: string;
    onClose: () => void;
    onDone: () => void;
}) {
    if (dialog.kind === 'delete') {
        return (
            <HolidayDeleteDialog
                holiday={dialog.holiday}
                today={today}
                onClose={onClose}
                onDeleted={onDone}
            />
        );
    }
    return (
        <HolidayFormDialog
            holiday={dialog.holiday}
            employees={employees}
            today={today}
            onClose={onClose}
            onSaved={onDone}
        />
    );
}

export function CompanyHolidaysManager({
    holidays,
    employees,
    today,
    canEdit,
}: Props) {
    const router = useRouter();
    const [dialog, setDialog] = useState<ActiveDialog>(null);
    const close = () => setDialog(null);
    const finish = () => {
        close();
        router.refresh();
    };

    return (
        <div className="space-y-4">
            <HolidayNotes />
            {canEdit && (
                <div className="flex justify-end">
                    <Button
                        onClick={() =>
                            setDialog({ kind: 'form', holiday: null })
                        }
                    >
                        <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                        Catat libur
                    </Button>
                </div>
            )}
            <HolidayList
                holidays={holidays}
                canEdit={canEdit}
                onEdit={(holiday) => setDialog({ kind: 'form', holiday })}
                onDelete={(holiday) => setDialog({ kind: 'delete', holiday })}
            />
            {canEdit && dialog && (
                <ActiveDialogView
                    dialog={dialog}
                    employees={employees}
                    today={today}
                    onClose={close}
                    onDone={finish}
                />
            )}
        </div>
    );
}
