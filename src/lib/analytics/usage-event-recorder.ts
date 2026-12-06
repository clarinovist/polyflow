import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/core/prisma';

/**
 * Shared ingestion guards for UsageEvent routes (/api/analytics/track for
 * next-auth users, /my/api/track for the PIN employee portal). In-memory per
 * process: good enough to stop bursts, not a distributed limiter.
 */

const DEDUP_WINDOW_MS = 3_000;
const DEDUP_RETENTION_MS = 10_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_EVENTS = 60;
const CLEANUP_INTERVAL_MS = 60_000;

/** userId prefix for employee-portal events (Employee ids, not User ids). */
export const EMPLOYEE_USER_ID_PREFIX = 'emp_';

const recentEvents = new Map<string, number>();
const rateLimits = new Map<string, { count: number; resetTime: number }>();

setInterval(() => {
    const now = Date.now();
    for (const [key, timestamp] of recentEvents.entries()) {
        if (now - timestamp > DEDUP_RETENTION_MS) recentEvents.delete(key);
    }
    for (const [key, data] of rateLimits.entries()) {
        if (now > data.resetTime) rateLimits.delete(key);
    }
}, CLEANUP_INTERVAL_MS);

/** Counts one call for `key`; true once it exceeds the per-minute budget. */
export function isRateLimited(key: string, now: number = Date.now()): boolean {
    const current = rateLimits.get(key);
    const next =
        !current || now > current.resetTime
            ? { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS }
            : { count: current.count + 1, resetTime: current.resetTime };
    rateLimits.set(key, next);
    return next.count > RATE_LIMIT_MAX_EVENTS;
}

/** True when the same key was seen within the dedup window; otherwise remembers it. */
export function isDuplicateEvent(
    key: string,
    now: number = Date.now(),
): boolean {
    const lastSeen = recentEvents.get(key);
    if (lastSeen && now - lastSeen < DEDUP_WINDOW_MS) return true;
    recentEvents.set(key, now);
    return false;
}

export function toEmployeeUserId(employeeId: string): string {
    return `${EMPLOYEE_USER_ID_PREFIX}${employeeId}`;
}

export function isEmployeeUserId(userId: string): boolean {
    return userId.startsWith(EMPLOYEE_USER_ID_PREFIX);
}

export function fromEmployeeUserId(userId: string): string {
    return userId.slice(EMPLOYEE_USER_ID_PREFIX.length);
}

export function recordUsageEvent(data: Prisma.UsageEventUncheckedCreateInput) {
    return prisma.usageEvent.create({ data });
}
