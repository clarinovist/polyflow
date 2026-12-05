import { auth } from '@/auth';
import { NextRequest, NextResponse } from 'next/server';
import { applyInteractionFeedback } from '@/lib/bot/interaction-feedback';

const STATUS = { not_found: 404, forbidden: 403 } as const;
const MESSAGE = {
    not_found: 'Interaction not found.',
    forbidden: 'Forbidden.',
} as const;

export async function POST(req: NextRequest) {
    const session = await auth();
    const userId = (session?.user as { id?: string } | undefined)?.id;
    if (!userId) {
        return NextResponse.json(
            { success: false, error: 'Unauthorized' },
            { status: 401 },
        );
    }

    const body = (await req.json().catch(() => null)) as {
        interactionId?: string;
        feedback?: 'UP' | 'DOWN';
    } | null;

    const { interactionId, feedback } = body || {};

    if (
        typeof interactionId !== 'string' ||
        !interactionId ||
        (feedback !== 'UP' && feedback !== 'DOWN')
    ) {
        return NextResponse.json(
            {
                success: false,
                error: 'interactionId and feedback (UP|DOWN) are required.',
            },
            { status: 400 },
        );
    }

    try {
        const result = await applyInteractionFeedback({
            interactionId,
            userId,
            feedback,
        });
        if (result !== 'ok') {
            return NextResponse.json(
                { success: false, error: MESSAGE[result] },
                { status: STATUS[result] },
            );
        }
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('[FEEDBACK] Failed:', error);
        return NextResponse.json(
            { success: false, error: 'Failed to save feedback.' },
            { status: 500 },
        );
    }
}
