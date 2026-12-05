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

    // Async clustering — best effort, never block chat response.
    // Learn from unanswered questions and from answers that say no guide exists.
    try {
        const outcome = resolveOutcome(input);
        if (outcome !== 'SUCCESS' || isKnowledgeGap(input.answer || '')) {
            const { sanitizeQuestion } = await import('./help-sanitizer');
            const { upsertCluster } = await import('./help-clustering');
            const sanitized = sanitizeQuestion(input.question);
            // Fire-and-forget — don't await blocking
            upsertCluster({
                question: input.question.slice(0, 500),
                redactedSample: sanitized,
            })
                .then(async (cluster) => {
                    if (!cluster) return;
                    const { maybeDraftForClusterId } =
                        await import('./help-learning');
                    await maybeDraftForClusterId(cluster.id);
                })
                .catch((error) => {
                    logger.error('Help cluster upsert rejected', {
                        module: 'HelpClustering',
                        error,
                    });
                });
        }
    } catch (error) {
        logger.error('Help clustering classification failed', {
            module: 'HelpClustering',
            error,
        });
    }

    // Feature signals — explicit asks and partially answered questions. Additive,
    // never blocks the chat response.
    try {
        const { sanitizeQuestion } = await import('./help-sanitizer');
        const { resolveSignalKind, upsertFeatureSignal } =
            await import('./feature-signals');
        const signalKind = resolveSignalKind(
            input.question,
            resolveOutcome(input),
        );
        if (signalKind) {
            upsertFeatureSignal({
                question: input.question.slice(0, 500),
                redactedSample: sanitizeQuestion(input.question),
                userId: input.userId,
                tenantId: input.tenantId,
                signalKind,
            }).catch((error) => {
                logger.error('Feature signal upsert rejected', {
                    module: 'FeatureSignals',
                    error,
                });
            });
        }
    } catch (error) {
        logger.error('Feature signal classification failed', {
            module: 'FeatureSignals',
            error,
        });
    }

    return interactionId;
}
