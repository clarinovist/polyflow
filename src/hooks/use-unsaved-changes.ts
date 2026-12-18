import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_MESSAGE =
    'Ada perubahan yang belum disimpan. Tinggalkan halaman ini?';

/**
 * Jaga perubahan yang belum disimpan: reload/tutup tab (beforeunload) dan klik
 * tautan di halaman yang sama (termasuk menu sidebar Next Link). Pola sama dengan
 * penjaga formulir SPK, tetapi status kotor dikendalikan pemanggil.
 */
export function useUnsavedChanges(isDirty: boolean, message = DEFAULT_MESSAGE) {
    const [prompt, setPrompt] = useState<string | null>(null);
    const pending = useRef<(() => void) | null>(null);
    const leaving = useRef(false);

    const request = useCallback(
        (action: () => void, customMessage?: string) => {
            if (!isDirty) {
                action();
                return;
            }
            pending.current = action;
            setPrompt(customMessage ?? message);
        },
        [isDirty, message],
    );
    const cancel = useCallback(() => {
        pending.current = null;
        setPrompt(null);
    }, []);
    const confirm = useCallback(() => {
        const action = pending.current;
        pending.current = null;
        setPrompt(null);
        action?.();
    }, []);

    useEffect(() => {
        if (!isDirty) return;
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (leaving.current) return;
            event.preventDefault();
            event.returnValue = '';
        };
        const click = (event: MouseEvent) => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey
            )
                return;
            const anchor = (event.target as Element | null)?.closest?.(
                'a[href]',
            ) as HTMLAnchorElement | null;
            if (
                !anchor ||
                anchor.hasAttribute('download') ||
                (anchor.target && anchor.target !== '_self')
            )
                return;
            const next = new URL(anchor.href, window.location.href);
            const isSamePage =
                next.origin === window.location.origin &&
                next.pathname === window.location.pathname &&
                next.search === window.location.search;
            if (!['http:', 'https:'].includes(next.protocol) || isSamePage)
                return;
            event.preventDefault();
            event.stopPropagation();
            request(() => {
                leaving.current = true;
                window.location.assign(next.href);
            });
        };
        window.addEventListener('beforeunload', beforeUnload);
        document.addEventListener('click', click, true);
        return () => {
            window.removeEventListener('beforeunload', beforeUnload);
            document.removeEventListener('click', click, true);
        };
    }, [isDirty, request]);

    return { request, prompt, cancel, confirm };
}
