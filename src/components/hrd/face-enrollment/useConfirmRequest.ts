'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FaceConfirmationReason } from '@/lib/face/enrollment-types';

export interface ConfirmRequest {
    employeeName: string;
    fileName: string;
    reasons: FaceConfirmationReason[];
}

/** Jembatan antrean unggah <-> dialog. Dijawab tepat sekali per permintaan. */
export function useConfirmRequest() {
    const [request, setRequest] = useState<ConfirmRequest | null>(null);
    const resolverRef = useRef<((isConfirmed: boolean) => void) | null>(null);

    const settle = useCallback((isConfirmed: boolean) => {
        const resolve = resolverRef.current;
        if (!resolve) return;
        resolverRef.current = null;
        setRequest(null);
        resolve(isConfirmed);
    }, []);

    const ask = useCallback(
        (next: ConfirmRequest) =>
            new Promise<boolean>((resolve) => {
                resolverRef.current = resolve;
                setRequest(next);
            }),
        [],
    );

    useEffect(() => () => settle(false), [settle]);

    return { request, ask, settle };
}
