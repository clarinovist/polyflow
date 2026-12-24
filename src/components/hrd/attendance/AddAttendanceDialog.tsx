'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { AddAttendanceFields } from './AddAttendanceFields';
import {
    initialForm,
    isFormComplete,
    type AddAttendanceForm,
    type AddAttendanceRequest,
} from './add-attendance-form';
import type { WorkShift } from './attendance-recap-types';
import { useEntryOptions } from './useEntryOptions';
import { useSubmitAttendance } from './useSubmitAttendance';

interface Props {
    request: AddAttendanceRequest | null;
    shifts: WorkShift[];
    onClose: () => void;
    /** Dipanggil setelah record berhasil dibuat (muat ulang data di pemanggil). */
    onSaved: () => void;
}

interface BodyProps extends Omit<Props, 'request'> {
    request: AddAttendanceRequest;
    onBusyChange: (busy: boolean) => void;
}

function useAddAttendanceForm({ request, shifts, ...callbacks }: BodyProps) {
    const [form, setForm] = useState(() => initialForm(request, shifts));
    const options = useEntryOptions(form.workDate);
    const submission = useSubmitAttendance(callbacks);
    const change = (changes: Partial<AddAttendanceForm>) =>
        setForm((current) => ({ ...current, ...changes }));
    const { state } = options;
    const isMissing =
        state.status === 'ready' &&
        !state.employees.some(
            (e) => e.employeeId === form.employee?.employeeId,
        );
    const canSubmit = !submission.isBusy && !isMissing && isFormComplete(form);
    return { form, change, options, canSubmit, ...submission };
}

function AddAttendanceBody(props: BodyProps) {
    const { form, change, options, canSubmit, submit, isBusy, error } =
        useAddAttendanceForm(props);

    return (
        <>
            <DialogHeader>
                <DialogTitle>Tambah Kehadiran</DialogTitle>
                <DialogDescription>
                    Catat hari hadir yang terlewat. Gaji mingguan di tanggal itu
                    ikut berubah. Slip bulanan yang sudah dibuat tidak berubah
                    otomatis.
                </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
                <AddAttendanceFields
                    form={form}
                    shifts={props.shifts}
                    options={options.state}
                    disabled={isBusy}
                    onRetryOptions={options.reload}
                    onChange={change}
                />
                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
            </div>
            <DialogFooter>
                <Button
                    variant="outline"
                    disabled={isBusy}
                    onClick={props.onClose}
                >
                    Batal
                </Button>
                <Button disabled={!canSubmit} onClick={() => submit(form)}>
                    {isBusy ? 'Menyimpan...' : 'Simpan kehadiran'}
                </Button>
            </DialogFooter>
        </>
    );
}

/** Dialog HRD untuk menambah hari hadir yang terlewat. */
export function AddAttendanceDialog({ request, onClose, ...rest }: Props) {
    const [isBusy, setIsBusy] = useState(false);
    return (
        <Dialog
            open={!!request}
            onOpenChange={(open) => {
                if (!open && !isBusy) onClose();
            }}
        >
            <DialogContent>
                {request && (
                    <AddAttendanceBody
                        request={request}
                        onClose={onClose}
                        onBusyChange={setIsBusy}
                        {...rest}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}
