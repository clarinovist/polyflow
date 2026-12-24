'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { addAttendanceAction } from '@/actions/hrd/attendance-entry';
import type { AddAttendanceForm } from './add-attendance-form';

const FALLBACK_ERROR = 'Gagal menambah kehadiran. Coba lagi.';

interface Options {
    onBusyChange: (busy: boolean) => void;
    onSaved: () => void;
    onClose: () => void;
}

function formatWorkDate(workDate: string): string {
    return new Date(`${workDate}T00:00:00.000Z`).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    });
}

function toPayload(form: AddAttendanceForm) {
    return {
        employeeId: form.employee?.employeeId,
        workDate: form.workDate,
        workShiftId: form.shiftId,
        clockIn: form.clockIn,
        clockOut: form.clockOut,
        reason: form.reason,
    };
}

/** Kirim isian sekali saja; galat disimpan untuk ditampilkan di dialog. */
export function useSubmitAttendance({
    onBusyChange,
    onSaved,
    onClose,
}: Options) {
    const [isBusy, setIsBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const inFlight = useRef(false);

    const setBusy = (busy: boolean) => {
        inFlight.current = busy;
        setIsBusy(busy);
        onBusyChange(busy);
    };

    const submit = async (form: AddAttendanceForm) => {
        if (inFlight.current) return;
        setBusy(true);
        setError(null);
        try {
            const res = await addAttendanceAction(toPayload(form));
            if (!res.success) {
                setError(res.error || FALLBACK_ERROR);
                return;
            }
            toast.success(
                `Kehadiran ${form.employee?.name} tanggal ${formatWorkDate(form.workDate)} sudah ditambahkan`,
            );
            onSaved();
            onClose();
        } catch {
            setError(FALLBACK_ERROR);
        } finally {
            setBusy(false);
        }
    };

    return { submit, isBusy, error };
}
