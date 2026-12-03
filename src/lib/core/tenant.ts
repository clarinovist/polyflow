import {
    getTenantDb,
    tenantContext,
    tenantIdContext,
    entitlementContext,
    getMainPrisma,
} from '@/lib/core/prisma';
import { actorContext } from '@/lib/core/actor-context';
import { alertCrossTenantContextLeak } from '@/lib/core/tenant-context-leak-alert';
import { PrismaClient } from '@prisma/client';
import type { Session } from 'next-auth';
import { headers } from 'next/headers';
import { cache } from 'react';

// Subdomain parsing lives in a client-safe module (no server-only imports) so
// it can be shared with client components like login-form.tsx. Imported here
// (and re-exported) for backward compatibility with existing server-side callers.
import { extractSubdomain } from '@/lib/core/subdomain';
import { assertTenantSession } from '@/lib/auth/tenant-session';
import { CentralIdentityService } from '@/services/auth/central-identity-service';
export { extractSubdomain };

export type TenantResolutionResult =
    | { type: 'NONE' }
    | { type: 'NOT_FOUND'; subdomain: string }
    | {
          type: 'RESOLVED';
          tenantDb: PrismaClient;
          tenantId: string;
          subdomain: string;
          activeModules: string[];
      };

/**
 * Pure header parsing — no DB access. Split out from resolveTenantContext so
 * the DB-dependent part below can be cached per-request keyed on the
 * (primitive, stable) subdomain string rather than on the headers object,
 * whose instance identity across calls within one request isn't guaranteed.
 */
function extractSubdomainFromHeaders(reqHeaders: {
    get: (name: string) => string | null;
}): string | null {
    let subdomain = reqHeaders.get('x-tenant-subdomain');

    if (!subdomain) {
        // Try host header first, then x-forwarded-host (set by nginx in Docker)
        const host = reqHeaders.get('host') || '';
        subdomain = extractSubdomain(host);

        if (!subdomain) {
            const forwardedHost = reqHeaders.get('x-forwarded-host') || '';
            subdomain = extractSubdomain(forwardedHost);
        }
    }

    return subdomain || null;
}

/**
 * Unified helper to resolve tenant DB target from standard HTTP Headers.
 * Checks x-tenant-subdomain > host > x-forwarded-host (for Docker/nginx).
 *
 * The DB-dependent resolution (tenant lookup + entitlements) is memoized per
 * request via React `cache()`, keyed by subdomain. A single request/render
 * commonly triggers several `withTenant`-wrapped calls (e.g. a layout's
 * permission check plus a page's data fetches) that all resolve the same
 * subdomain — without this, each one re-queried the main DB independently.
 */
export async function resolveTenantContext(reqHeaders: {
    get: (name: string) => string | null;
}): Promise<TenantResolutionResult> {
    const subdomain = extractSubdomainFromHeaders(reqHeaders);

    if (!subdomain) {
        return { type: 'NONE' };
    }

    return resolveTenantBySubdomain(subdomain);
}

function centralIdentityServiceForTenant(tenantDb: PrismaClient) {
    return new CentralIdentityService({
        mainDb: getMainPrisma(),
        loadTenantDb: async () => tenantDb,
    });
}

async function requireMatchingTenantSession(
    session: Session | null,
    result: Extract<TenantResolutionResult, { type: 'RESOLVED' }>,
): Promise<void> {
    if (!session?.user?.id) return;
    const requireLocalBinding =
        process.env.REQUIRE_TENANT_SESSION_BINDING === 'true';
    // Legacy LOCAL sessions have no tenant claims. Preserve rollout
    // compatibility without constructing MAIN-dependent validators; CENTRAL
    // and newly tenant-bound sessions always take the fail-closed path below.
    if (
        !session.user.globalAccountId &&
        !session.user.tenantId &&
        !requireLocalBinding
    )
        return;
    await assertTenantSession(
        session,
        { tenantId: result.tenantId, subdomain: result.subdomain },
        session.user.globalAccountId
            ? centralIdentityServiceForTenant(result.tenantDb)
            : null,
        { requireLocalBinding },
    );
}

const resolveTenantBySubdomain = cache(async function resolveTenantBySubdomain(
    subdomain: string,
): Promise<TenantResolutionResult> {
    let targetDbUrl: string | null = null;
    let resolvedTenantId: string | null = null;
    // Captured once, before this request's own context (if any) is set below —
    // used after resolution to tell a genuine cross-tenant leak (dangerous)
    // apart from a same-tenant nested withTenant call (benign, see
    // docs/plan/2026-08-14-tenant-context-leak-investigation.md §4.5/§9).
    const leakedTenantIdAtEntry = tenantIdContext.getStore() ?? null;
    const activeTenantDbAtEntry = tenantContext.getStore();
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            // CRITICAL: Always use mainPrisma for tenant lookup.
            // The prisma proxy routes to tenant DB if AsyncLocalStorage context
            // is leaked from a previous request — but the Tenant table only
            // exists in the main database. Using the proxy here causes
            // "Tenant not found" errors when context leaks.
            const { getMainPrisma } = await import('@/lib/core/prisma');
            const mainPrisma = getMainPrisma();
            const tenant = await mainPrisma.tenant.findUnique({
                where: { subdomain },
            });
            targetDbUrl = tenant?.dbUrl || null;
            if (targetDbUrl) {
                resolvedTenantId = tenant?.id ?? null;
                break;
            }
            // Tenant not found — might be stale cache, retry once
            if (attempt < 3) {
                console.warn(
                    `[resolveTenantContext] Tenant "${subdomain}" not found on attempt ${attempt}, retrying... (activeTenantContext=${!!activeTenantDbAtEntry}, tenantResult=${JSON.stringify(tenant)})`,
                );
                await new Promise((r) => setTimeout(r, 100 * attempt));
            } else {
                console.error(
                    `[resolveTenantContext] FINAL attempt failed: tenant=${JSON.stringify(tenant)}, activeTenantContext=${!!activeTenantDbAtEntry}`,
                );
            }
        } catch (error) {
            console.error(
                `[resolveTenantContext] Error fetching tenant (attempt ${attempt}):`,
                error,
            );
            if (attempt < 3)
                await new Promise((r) => setTimeout(r, 100 * attempt));
        }
    }

    if (!targetDbUrl) {
        console.error(
            `[resolveTenantContext] NOT_FOUND for subdomain="${subdomain}" — tenant query returned null.`,
        );
        return { type: 'NOT_FOUND', subdomain };
    }

    if (
        leakedTenantIdAtEntry &&
        resolvedTenantId &&
        leakedTenantIdAtEntry !== resolvedTenantId
    ) {
        // Same-tenant nested resolution is benign (see comment above); only
        // a mismatched tenant ID is a real leak worth waking someone up for.
        console.warn(
            `[resolveTenantContext] LEAKED cross-tenant context for subdomain="${subdomain}" ` +
                `(leakedFrom=${leakedTenantIdAtEntry}, resolved=${resolvedTenantId}) — tenant lookup used mainPrisma`,
        );
        alertCrossTenantContextLeak({
            subdomain,
            leakedFromTenantId: leakedTenantIdAtEntry,
            resolvedTenantId,
        });
    }

    const tenantDb = getTenantDb(targetDbUrl);

    // Entitlements fetched alongside the tenant lookup — this whole function
    // is memoized per request (see resolveTenantBySubdomain above), so this
    // only runs once even when called by multiple withTenant actions.
    let activeModules: string[] = [];
    try {
        const { getMainPrisma } = await import('@/lib/core/prisma');
        const mainPrisma = getMainPrisma();
        const now = new Date();
        const rows = await mainPrisma.tenantModule.findMany({
            where: {
                tenantId: resolvedTenantId!,
                status: 'ACTIVE',
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
            select: { moduleKey: true },
        });
        activeModules = rows.map((r) => r.moduleKey);
    } catch {
        // Entitlement query failed — fail-closed: no modules
        activeModules = [];
    }

    return {
        type: 'RESOLVED',
        tenantDb,
        tenantId: resolvedTenantId!,
        subdomain,
        activeModules,
    };
});

/**
 * Higher Order Function to wrap Next.js Server Actions.
 * It extracts the subdomain from headers and runs the action within an `AsyncLocalStorage` context.
 */
export function withTenant<T extends (...args: never[]) => Promise<unknown>>(
    action: T,
): T {
    return (async (...args: Parameters<T>) => {
        const reqHeaders = await headers();
        const result = await resolveTenantContext(reqHeaders);

        if (result.type === 'NONE') {
            // Still inject actor context even without tenant
            let actorUserId = SYSTEM_USER_ID;
            try {
                const session = await auth();
                if (session?.user?.id) actorUserId = session.user.id;
            } catch {
                // No session — keep SYSTEM fallback
            }
            return actorContext.run({ userId: actorUserId }, () =>
                action(...args),
            );
        }

        if (result.type === 'NOT_FOUND') {
            throw new Error(
                `Tenant database not found for subdomain: ${result.subdomain}`,
            );
        }

        // Run the action inside the AsyncLocalStorage context
        // Resolve actor from session (best-effort; falls back to SYSTEM for unauthenticated calls)
        let actorUserId = SYSTEM_USER_ID;
        let tenantSession: Session | null = null;
        try {
            tenantSession = await auth();
            if (tenantSession?.user?.id) actorUserId = tenantSession.user.id;
        } catch {
            // No session (e.g. cron, script) — keep SYSTEM fallback
        }

        await requireMatchingTenantSession(tenantSession, result);

        return tenantContext.run(result.tenantDb, () =>
            tenantIdContext.run(result.tenantId, () =>
                entitlementContext.run(result.activeModules, () =>
                    actorContext.run({ userId: actorUserId }, () =>
                        action(...args),
                    ),
                ),
            ),
        );
    }) as T;
}

/**
 * Higher Order Function to wrap Next.js App Router API Handlers (GET, POST, etc.)
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';

/** Fallback userId for unauthenticated/system contexts. */
const SYSTEM_USER_ID = 'system';

/**
 * Helper for Server Component data fetching.
 * Usage: const getData = withTenantPage(async () => { ... });
 *        export default async function Page() { const data = await getData(); }
 */
export function withTenantPage<
    T extends (...args: never[]) => Promise<unknown>,
>(fetchData: T): T {
    return withTenant(fetchData);
}

/** Route-handler context arg (Next.js passes `{ params }` as the second argument). */
type RouteContext = { params: Promise<Record<string, string | string[]>> };

export function withTenantRoute(
    handler: (
        req: NextRequest,
        ...args: RouteContext[]
    ) =>
        | Promise<NextResponse | Response | undefined | void>
        | NextResponse
        | Response
        | undefined
        | void,
) {
    return async (req: NextRequest, ...args: RouteContext[]) => {
        const result = await resolveTenantContext(req.headers);

        if (result.type === 'NONE') {
            return handler(req, ...args);
        }

        if (result.type === 'NOT_FOUND') {
            return NextResponse.json(
                {
                    error: `Tenant database not found for subdomain: ${result.subdomain}`,
                },
                { status: 404 },
            );
        }

        let actorUserId = SYSTEM_USER_ID;
        let tenantSession: Session | null = null;
        try {
            tenantSession = await auth();
            if (tenantSession?.user?.id) actorUserId = tenantSession.user.id;
        } catch {
            // No session — keep SYSTEM fallback
        }

        await requireMatchingTenantSession(tenantSession, result);

        return tenantContext.run(result.tenantDb, () =>
            tenantIdContext.run(result.tenantId, () =>
                actorContext.run({ userId: actorUserId }, () =>
                    handler(req, ...args),
                ),
            ),
        );
    };
}
