import { NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/core/cron-auth';
import { runFindingsCycle } from '@/lib/findings/findings-cycle';

// Daily findings cycle (detectors → Finding rows). The legacy Telegram digest
// that used to share this route was removed on 2026-12-05.
export async function GET(req: Request) {
    const auth = verifyCronAuth(req);
    if (!auth.ok) {
        return new NextResponse(auth.body, { status: auth.status });
    }

    try {
        const findingsCycle = await runFindingsCycle();
        return NextResponse.json({
            findingsCycle,
            executedAt: new Date().toISOString(),
        });
    } catch (error) {
        console.error('[FINDINGS] cycle error:', error);
        return NextResponse.json(
            { error: 'Internal Server Error' },
            { status: 500 },
        );
    }
}
