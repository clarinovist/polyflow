'use client';

import { useCallback, useState } from 'react';
import { listFaceEnrollmentAction } from '@/actions/hrd/face-enrollment';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';

const NETWORK_MESSAGE = 'Periksa koneksi lalu coba lagi.';

interface ListState {
    /** null = daftar belum pernah berhasil dimuat (beda dengan kosong). */
    employees: FaceEnrollmentEmployee[] | null;
    loadError: string | null;
}

export function useFaceEnrollmentList(
    initialEmployees: FaceEnrollmentEmployee[] | null,
    initialError: string | null,
) {
    const [state, setState] = useState<ListState>({
        employees: initialEmployees,
        loadError: initialError,
    });

    /** Gagal menyegarkan: daftar lama tetap tampil bersama galatnya. */
    const refresh = useCallback(async () => {
        const fail = (loadError: string) =>
            setState((current) => ({ ...current, loadError }));
        try {
            const result = await listFaceEnrollmentAction();
            if (!result.success) return fail(result.error);
            setState({ employees: result.data, loadError: null });
        } catch {
            fail(NETWORK_MESSAGE);
        }
    }, []);

    return { ...state, refresh };
}
