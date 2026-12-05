import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Deployment id of the running build, compared by open tabs to detect that
 * they predate a deploy. The same value is already public in every page's
 * `<html data-dpl-id>`, so no auth or tenant context is needed.
 */
export function GET() {
    return NextResponse.json(
        { deploymentId: process.env.NEXT_DEPLOYMENT_ID || null },
        { headers: { 'Cache-Control': 'no-store' } },
    );
}
