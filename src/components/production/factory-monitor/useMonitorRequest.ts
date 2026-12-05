import { useCallback, useEffect, useRef, useState } from 'react';

export type MonitorActionResult<T> =
    | { success: true; data: T }
    | { success: false; error: string };

export interface MonitorRequestState<T> {
    data: T | null;
    error: string | null;
    isLoading: boolean;
    retry: () => void;
}

/**
 * Loads one factory monitor block. `arg` must be a primitive: a new object on
 * every render would reload forever. A response from an older request is
 * dropped, so a slow 90-day read cannot overwrite a 7-day read.
 */
export function useMonitorRequest<T, A extends number | string>(
    loader: (arg: A) => Promise<MonitorActionResult<T>>,
    arg: A,
    loadError: string,
): MonitorRequestState<T> {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const requestSeq = useRef(0);

    const load = useCallback(
        async (value: A) => {
            const seq = ++requestSeq.current;
            setIsLoading(true);
            setError(null);
            try {
                const res = await loader(value);
                if (seq !== requestSeq.current) return;
                if (res.success) {
                    setData(res.data);
                } else {
                    setData(null);
                    setError(res.error || loadError);
                }
            } catch {
                if (seq !== requestSeq.current) return;
                setData(null);
                setError(loadError);
            } finally {
                if (seq === requestSeq.current) setIsLoading(false);
            }
        },
        [loader, loadError],
    );

    useEffect(() => {
        void load(arg);
    }, [arg, load]);

    return { data, error, isLoading, retry: () => void load(arg) };
}
