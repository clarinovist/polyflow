'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
    isExcludedPath,
    resolveFeatureFromPath,
} from '@/lib/analytics/feature-registry';
import {
    USER_ANALYTICS_SESSION_KEY,
    clearAnalyticsSessionId,
    getOrCreateAnalyticsSessionId,
    sendUsageBeacon,
} from '@/lib/analytics/usage-beacon';

const TRACK_ENDPOINT = '/api/analytics/track';

export function FeatureUsageTracker() {
    const pathname = usePathname();
    const { data: session, status } = useSession();
    const lastTrackedKeyRef = useRef<string | null>(null);
    const activeUserIdRef = useRef<string | null>(null);

    // Clean session ID on signout or user change (Fix 3)
    useEffect(() => {
        if (status === 'unauthenticated') {
            clearAnalyticsSessionId(USER_ANALYTICS_SESSION_KEY);
            lastTrackedKeyRef.current = null;
            activeUserIdRef.current = null;
        } else if (
            session?.user?.id &&
            activeUserIdRef.current !== session.user.id
        ) {
            if (activeUserIdRef.current !== null) {
                clearAnalyticsSessionId(USER_ANALYTICS_SESSION_KEY);
            }
            activeUserIdRef.current = session.user.id;
            lastTrackedKeyRef.current = null;
        }
    }, [status, session]);

    useEffect(() => {
        // Fix 2: Only track when user is actively authenticated
        if (status !== 'authenticated' || !session?.user?.id || !pathname)
            return;

        // Unregistered (but not excluded) pages are still sent: the server
        // records them as 'unmapped' so new pages surface in usage analytics.
        if (isExcludedPath(pathname)) return;
        const featureKey =
            resolveFeatureFromPath(pathname)?.featureKey ?? 'unmapped';

        const trackKey = `${pathname}::${featureKey}`;
        if (lastTrackedKeyRef.current === trackKey) {
            return;
        }

        void sendUsageBeacon(TRACK_ENDPOINT, {
            pathname,
            sessionId: getOrCreateAnalyticsSessionId(
                USER_ANALYTICS_SESSION_KEY,
            ),
        }).then((sent) => {
            if (sent) lastTrackedKeyRef.current = trackKey;
        });
    }, [pathname, status, session]);

    return null;
}
