'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAttendanceEntryOptions } from '@/actions/hrd/attendance-entry';
import type { AttendanceEntryOption } from '@/services/hrd/attendance-entry-service';

export type EntryOptionsState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; employees: AttendanceEntryOption[] };

const LOAD_ERROR = 'Gagal memuat daftar karyawan';

/** Pilihan karyawan untuk satu tanggal. Respons usang diabaikan. */
export function useEntryOptions(workDate: string) {
    const [state, setState] = useState<EntryOptionsState>({
        status: 'loading',
    });
    const latestRequest = useRef(0);

    const reload = useCallback(async () => {
        const requestId = ++latestRequest.current;
        if (!workDate) {
            setState({ status: 'idle' });
            return;
        }
        setState({ status: 'loading' });
        try {
            const res = await getAttendanceEntryOptions(workDate);
            if (requestId !== latestRequest.current) return;
            setState(
                res.success
                    ? { status: 'ready', employees: res.data }
                    : { status: 'error', message: res.error || LOAD_ERROR },
            );
        } catch {
            if (requestId === latestRequest.current) {
                setState({ status: 'error', message: LOAD_ERROR });
            }
        }
    }, [workDate]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { state, reload };
}
