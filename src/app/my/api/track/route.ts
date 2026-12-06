import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { resolveTenantContext } from '@/lib/core/tenant';
import {
    EMPLOYEE_PORTAL_SOURCE,
    resolveEmployeePortalFeature,
} from '@/lib/analytics/feature-registry';
import {
    isDuplicateEvent,
    isRateLimited,
    recordUsageEvent,
    toEmployeeUserId,
} from '@/lib/analytics/usage-event-recorder';

const trackSchema = z.object({
    pathname: z.string().min(1).max(500),
    sessionId: z.string().max(100).optional(),
});

function jsonError(error: string, status: number) {
    return NextResponse.json({ error }, { status });
}

/**
 * Page-view ingestion for the employee portal. Lives under /my because the
 * emp_session cookie is scoped to path /my. requireEmployeeSession re-checks
 * the employee (ACTIVE + PIN still set) in the host tenant's DB, so a token
 * cannot record events for a tenant the employee does not belong to.
 */
export async function POST(req: NextRequest) {
    try {
        const session = await requireEmployeeSession().catch(() => null);
        if (!session) return jsonError('Unauthorized', 401);

        const tenantRes = await resolveTenantContext(req.headers);
        if (tenantRes.type !== 'RESOLVED') {
            return jsonError('Invalid or unresolved tenant context', 403);
        }
        const tenantId = tenantRes.tenantId;
        if (session.tenantId && session.tenantId !== tenantId) {
            return jsonError('Session belongs to another tenant', 403);
        }

        const userId = toEmployeeUserId(session.employeeId);
        if (isRateLimited(`${tenantId}:${userId}`)) {
            return jsonError('Too many tracking requests', 429);
        }

        let bodyRaw: unknown;
        try {
            bodyRaw = await req.json();
        } catch {
            return jsonError('Invalid JSON body', 400);
        }
        const parsed = trackSchema.safeParse(bodyRaw);
        if (!parsed.success) return jsonError('Invalid request payload', 400);

        const feature = resolveEmployeePortalFeature(parsed.data.pathname);
        if (!feature) {
            return jsonError('Path is not a tracked employee portal page', 400);
        }

        const sessionId = (parsed.data.sessionId || 'session-default').slice(
            0,
            100,
        );
        const dedupKey = `${tenantId}:${userId}:${feature.featureKey}:FEATURE_VIEW:${sessionId}`;
        if (isDuplicateEvent(dedupKey)) {
            return NextResponse.json({ success: true, deduplicated: true });
        }

        await recordUsageEvent({
            tenantId,
            userId,
            featureKey: feature.featureKey,
            moduleKey: feature.moduleKey,
            eventType: 'FEATURE_VIEW',
            source: EMPLOYEE_PORTAL_SOURCE,
            sessionId,
        });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error(
            '[UsageAnalyticsIngestion:my] Error tracking event:',
            error,
        );
        return jsonError('Internal server error', 500);
    }
}
