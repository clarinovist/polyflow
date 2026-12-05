/**
 * Thumbs up/down on an assistant answer. Only the user who asked may rate it.
 * The rating adjusts the counters of the guide articles the answer cited, and
 * a thumbs-down feeds the auto-learn loop (new draft or a revision draft).
 */

import type { HelpFeedback } from '@prisma/client';
import { getMainPrisma } from '@/lib/core/prisma';
import { queueHelpLearning } from './chat-audit';

export type FeedbackResult = 'ok' | 'not_found' | 'forbidden';

type MainDb = ReturnType<typeof getMainPrisma>;

const COUNTER: Record<HelpFeedback, 'helpfulCount' | 'notHelpfulCount'> = {
    UP: 'helpfulCount',
    DOWN: 'notHelpfulCount',
};

async function adjustArticleCounters(
    tx: Pick<MainDb, 'helpArticle'>,
    slugs: string[],
    previous: HelpFeedback | null,
    next: HelpFeedback,
) {
    if (!slugs.length) return;
    const where = { slug: { in: slugs } };
    if (previous) {
        // Never below zero, even if counters were edited by hand.
        await tx.helpArticle.updateMany({
            where: { ...where, [COUNTER[previous]]: { gt: 0 } },
            data: { [COUNTER[previous]]: { decrement: 1 } },
        });
    }
    await tx.helpArticle.updateMany({
        where,
        data: { [COUNTER[next]]: { increment: 1 } },
    });
}

export async function applyInteractionFeedback(input: {
    interactionId: string;
    userId: string;
    tenantId: string;
    feedback: HelpFeedback;
}): Promise<FeedbackResult> {
    const db = getMainPrisma();
    const interaction = await db.helpInteraction.findUnique({
        where: { id: input.interactionId },
        select: {
            id: true,
            userId: true,
            tenantId: true,
            question: true,
            answerPreview: true,
            citedSlugs: true,
            feedback: true,
        },
    });
    if (!interaction) return 'not_found';
    // Strict ownership within one tenant: anonymous interactions, other users
    // and answers given in another workspace cannot be rated.
    if (
        !interaction.userId ||
        interaction.userId !== input.userId ||
        interaction.tenantId !== input.tenantId
    )
        return 'forbidden';
    if (interaction.feedback === input.feedback) return 'ok';

    await db.$transaction(async (tx) => {
        await tx.helpInteraction.update({
            where: { id: interaction.id },
            data: { feedback: input.feedback },
        });
        await adjustArticleCounters(
            tx,
            interaction.citedSlugs,
            interaction.feedback,
            input.feedback,
        );
    });

    if (input.feedback === 'DOWN') {
        queueHelpLearning(
            interaction.question,
            interaction.answerPreview,
            'PARTIAL',
            {
                disliked: true,
            },
        );
    }
    return 'ok';
}
