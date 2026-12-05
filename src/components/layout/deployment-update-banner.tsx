'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
    fetchServerDeploymentId,
    isDeploymentStale,
    readPageDeploymentId,
} from '@/lib/deployment/version-skew';

// API rate limit is shared per IP (one factory NAT), so keep checks sparse.
const CHECK_INTERVAL_MS = 5 * 60_000;
const MIN_CHECK_GAP_MS = 60_000;

/**
 * Warns that the app was updated while this tab stayed open. Submitting from
 * a stale tab fails (Server Action IDs changed), so the operator is asked to
 * note unsaved input and reload. Never reloads by itself: that would drop drafts.
 */
export function DeploymentUpdateBanner() {
    const [isStale, setIsStale] = useState(false);

    useEffect(() => {
        const pageId = readPageDeploymentId();
        if (!pageId) return;

        let lastCheckAt = 0;
        let isDone = false;

        const check = async () => {
            if (isDone || document.visibilityState !== 'visible') return;
            const now = Date.now();
            if (now - lastCheckAt < MIN_CHECK_GAP_MS) return;
            lastCheckAt = now;

            const serverId = await fetchServerDeploymentId();
            if (!isDone && isDeploymentStale(pageId, serverId)) {
                isDone = true;
                setIsStale(true);
            }
        };

        const intervalId = window.setInterval(check, CHECK_INTERVAL_MS);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('focus', check);
        return () => {
            isDone = true;
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', check);
            window.removeEventListener('focus', check);
        };
    }, []);

    if (!isStale) return null;

    return (
        <div
            role="alert"
            className="fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[60] mx-auto flex max-w-xl flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-lg dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50 print:hidden"
        >
            <p className="min-w-0 flex-1">
                Aplikasi sudah diperbarui. Catat isian yang belum disimpan, lalu
                muat ulang halaman sebelum menyimpan.
            </p>
            <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-amber-600 px-3 font-semibold text-white hover:bg-amber-700"
            >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                Muat ulang
            </button>
        </div>
    );
}
