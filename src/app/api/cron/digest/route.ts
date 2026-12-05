import { NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/core/cron-auth';
import { sweepPendingRecipes } from '@/lib/bot/recipes/recipe-auto-approve';
import { runFindingsCycle } from '@/lib/findings/findings-cycle';

// Daily cycle: findings detectors, then the auto-review sweep for recipes the
// model proposed. The legacy Telegram digest that used to share this route was
// removed on 2026-12-05.
export async function GET(req: Request) {
    const auth = verifyCronAuth(req);
    if (!auth.ok) {
        return new NextResponse(auth.body, { status: auth.status });
    }

    try {
        const findingsCycle = await runFindingsCycle();
        const recipeSweep = await sweepRecipesSafely();
        return NextResponse.json({
            findingsCycle,
            recipeSweep,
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

/** A failed sweep is logged and reported, but never fails the findings cycle. */
async function sweepRecipesSafely() {
    try {
        return await sweepPendingRecipes();
    } catch (error) {
        console.error('[RECIPES] auto-review sweep error:', error);
        return { status: 'failed' as const };
    }
}
