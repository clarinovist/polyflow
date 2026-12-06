/**
 * Browser-side helpers shared by FeatureUsageTracker (next-auth) and
 * EmployeeUsageTracker (PIN portal). Every failure is swallowed on purpose:
 * analytics must never break navigation.
 */

export const USER_ANALYTICS_SESSION_KEY = 'pf_analytics_session_id';
export const EMPLOYEE_ANALYTICS_SESSION_KEY =
    'pf_employee_analytics_session_id';

function newSessionId(): string {
    return typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `sess_${Math.random().toString(36).slice(2, 10)}_${Date.now()}`;
}

export function getOrCreateAnalyticsSessionId(storageKey: string): string {
    if (typeof window === 'undefined') return 'server-session';
    try {
        const existing = sessionStorage.getItem(storageKey);
        if (existing) return existing;
        const created = newSessionId();
        sessionStorage.setItem(storageKey, created);
        return created;
    } catch {
        return 'fallback-session';
    }
}

export function clearAnalyticsSessionId(storageKey: string): void {
    try {
        sessionStorage.removeItem(storageKey);
    } catch {
        // Ignore storage errors
    }
}

/** Queues the payload via sendBeacon, falling back to a keepalive fetch. Resolves true when sent. */
export async function sendUsageBeacon(
    endpoint: string,
    payload: Record<string, unknown>,
): Promise<boolean> {
    const body = JSON.stringify(payload);
    try {
        if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
            const blob = new Blob([body], { type: 'application/json' });
            if (navigator.sendBeacon(endpoint, blob)) return true;
        }
    } catch {
        // Fall through to fetch
    }
    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true,
        });
        return res.ok;
    } catch {
        return false;
    }
}
