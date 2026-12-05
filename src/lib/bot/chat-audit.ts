import { logger } from '@/lib/config/logger';
import { logActivity } from '@/lib/tools/audit';
import { recordVirtualCsMetric } from '@/lib/bot/metrics';
import { getMainPrisma } from '@/lib/core/prisma';
import { HelpOutcome } from '@prisma/client';
import type { AssistantDisposition } from './assistant-types';
import { hasUnresolvedAnswer, isKnowledgeGap } from './answer-quality';

export type VirtualCsAuditInput = {
    channel: 'telegram' | 'web' | 'telegram_mini_app';
    product: 'polyflow';
    question: string;
    answer?: string;
    allowed: boolean;
    blockedReason?: string;
    success: boolean;
    userId?: string;
    tenantId?: string;
    requesterName?: string;
    latencyMs: number;
    confidence?: number;
    citedSlugs?: string[];
    conversationId?: string;
    requestId?: string;
    disposition?: AssistantDisposition;
};

function compactQuestion(question: string): string {
    return question.replace(/\s+/g, ' ').trim().slice(0, 220);
}

function compactAnswer(answer: string): string {
    return answer.replace(/\s+/g, ' ').trim().slice(0, 500);
}

const GENERIC_FAILURE_PATTERNS = [
    /(?:tidak|belum) (?:dapat|bisa) merangkum/i,
    /gangguan koneksi/i,
    /tidak dikenali/i,
    /sedang mengalami/i,
    /Network Error/i,
];

export function resolveOutcome(input: VirtualCsAuditInput): HelpOutcome {
    if (!input.allowed) return 'BLOCKED';
    if (!input.success) return 'FAILED';
    if (input.disposition === 'ESCALATE') return 'ESCALATED';
    if (input.disposition === 'NEEDS_CLARIFICATION') return 'PARTIAL';

    const answer = (input.answer || '').trim();
    if (answer.length < 10) return 'FAILED';
    if (GENERIC_FAILURE_PATTERNS.some((p) => p.test(answer))) return 'FAILED';
    if (hasUnresolvedAnswer(answer)) return 'PARTIAL';
    return 'SUCCESS';
}

/**
 * Feature signals — explicit asks and partially answered questions. Shared by
 * the legacy chat audit and the durable projection. Additive: never throws and
 * never blocks the chat response.
 */
export async function queueFeatureSignal(
    question: string,
    outcome: HelpOutcome,
    who: { userId?: string | null; tenantId?: string | null },
): Promise<void> {
    try {
        const { sanitizeQuestion } = await import('./help-sanitizer');
        const { resolveSignalKind, upsertFeatureSignal } =
            await import('./feature-signals');
        const signalKind = resolveSignalKind(question, outcome);
        if (!signalKind) return;
        upsertFeatureSignal({
            question: question.slice(0, 500),
            redactedSample: sanitizeQuestion(question),
            userId: who.userId ?? undefined,
            tenantId: who.tenantId ?? undefined,
            signalKind,
        }).catch((error) => {
            logger.error('Feature signal upsert rejected', {
                module: 'FeatureSignals',
                error,
            });
        });
    } catch (error) {
        logger.error('Feature signal classification failed', {
            module: 'FeatureSignals',
            error,
        });
    }
}

/**
 * Feed the auto-learn loop: unanswered questions, and answers that say no guide
 * exists, become a cluster and a draft article for review. Fire-and-forget;
 * never blocks or fails the chat response. Used by every assistant runtime.
 */
export function queueHelpLearning(
    question: string,
    answer: string,
    outcome: HelpOutcome,
    options: { disliked?: boolean } = {},
): void {
    if (outcome === 'SUCCESS' && !options.disliked && !isKnowledgeGap(answer))
        return;
    void (async () => {
        const { sanitizeQuestion } = await import('./help-sanitizer');
        const { upsertCluster } = await import('./help-clustering');
        const cluster = await upsertCluster({
            question: question.slice(0, 500),
            redactedSample: sanitizeQuestion(question),
        });
        if (!cluster) return;
        const { maybeDraftForClusterId } = await import('./help-learning');
        await maybeDraftForClusterId(cluster.id, options);
    })().catch((error) => {
        logger.error('Help learning queue failed', {
            module: 'HelpClustering',
            error,
        });
    });
}

export async function logVirtualCsEvent(
    input: VirtualCsAuditInput,
): Promise<string | null> {
    recordVirtualCsMetric(input.channel, input.allowed, input.success);

    const level = input.success ? (input.allowed ? 'info' : 'warn') : 'error';
    const context = {
        module: 'VirtualCS',
        channel: input.channel,
        product: input.product,
        allowed: input.allowed,
        blockedReason: input.blockedReason,
        requesterName: input.requesterName,
        latencyMs: input.latencyMs,
        question: compactQuestion(input.question),
        citedSlugs: input.citedSlugs || [],
    };

    if (level === 'error') logger.error('Virtual CS request failed', context);
    else if (level === 'warn')
        logger.warn('Virtual CS request blocked by guardrails', context);
    else logger.info('Virtual CS request served', context);

    let interactionId: string | null = null;
    try {
        const mainDb = getMainPrisma();
        const data = {
            tenantId: input.tenantId || null,
            userId: input.userId || null,
            channel: input.channel,
            question: input.question.trim().slice(0, 2000),
            answerPreview: input.answer ? compactAnswer(input.answer) : '',
            outcome: resolveOutcome(input),
            confidence: input.confidence ?? null,
            latencyMs: input.latencyMs,
            blockedReason: input.blockedReason || null,
            conversationId: input.conversationId || null,
            requestId: input.requestId ?? undefined,
            citedSlugs: input.citedSlugs ?? [],
        };
        const interaction =
            input.requestId && input.tenantId && input.userId
                ? await mainDb.helpInteraction.upsert({
                      where: {
                          tenantId_userId_channel_requestId: {
                              tenantId: input.tenantId,
                              userId: input.userId,
                              channel: input.channel,
                              requestId: input.requestId,
                          },
                      },
                      create: data,
                      update: data,
                  })
                : await mainDb.helpInteraction.create({ data });
        interactionId = interaction.id;
    } catch (error) {
        logger.error('Failed to persist HelpInteraction', {
            module: 'VirtualCS',
            channel: input.channel,
            error,
        });
    }

    const auditUserId = input.userId || process.env.OPENCLAW_SYSTEM_USER_ID;
    if (auditUserId) {
        try {
            await logActivity({
                userId: auditUserId,
                action: input.allowed
                    ? 'VIRTUAL_CS_QUERY_ALLOWED'
                    : 'VIRTUAL_CS_QUERY_BLOCKED',
                entityType: 'VirtualCS',
                entityId: input.product,
                details: `${input.channel.toUpperCase()} | ${compactQuestion(input.question)}`,
                changes: {
                    channel: input.channel,
                    success: input.success,
                    allowed: input.allowed,
                    blockedReason: input.blockedReason || null,
                    requesterName: input.requesterName || null,
                    latencyMs: input.latencyMs,
                    citedSlugs: input.citedSlugs || [],
                },
            });
        } catch (error) {
            logger.error('Failed to persist Virtual CS audit log', {
                module: 'VirtualCS',
                channel: input.channel,
                error,
            });
        }
    }

    queueHelpLearning(
        input.question,
        input.answer || '',
        resolveOutcome(input),
    );

    await queueFeatureSignal(input.question, resolveOutcome(input), {
        userId: input.userId,
        tenantId: input.tenantId,
    });

    return interactionId;
}
