'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { resolveEmployeePortalFeature } from '@/lib/analytics/feature-registry';
import {
    EMPLOYEE_ANALYTICS_SESSION_KEY,
    getOrCreateAnalyticsSessionId,
    sendUsageBeacon,
} from '@/lib/analytics/usage-beacon';

// Must stay under /my: the emp_session cookie is scoped to that path.
const EMPLOYEE_TRACK_ENDPOINT = '/my/api/track';

/** Page-view tracker for the PIN employee portal; mount only for a logged-in employee. */
export function EmployeeUsageTracker() {
    const pathname = usePathname();
    const lastTrackedKeyRef = useRef<string | null>(null);

    useEffect(() => {
        if (!pathname) return;
        const feature = resolveEmployeePortalFeature(pathname);
        if (!feature) return;

        const trackKey = `${pathname}::${feature.featureKey}`;
        if (lastTrackedKeyRef.current === trackKey) return;

        void sendUsageBeacon(EMPLOYEE_TRACK_ENDPOINT, {
            pathname,
            sessionId: getOrCreateAnalyticsSessionId(
                EMPLOYEE_ANALYTICS_SESSION_KEY,
            ),
        }).then((sent) => {
            if (sent) lastTrackedKeyRef.current = trackKey;
        });
    }, [pathname]);

    return null;
}
