/**
 * Supervised auto-learn: draft guide articles for questions the assistant
 * could not answer. One unanswered question is enough to trigger a draft.
 * Nothing is auto-published; drafts wait in PENDING_REVIEW for a super-admin.
 */

import type { HelpQuestionCluster } from '@prisma/client';
import { getMainPrisma } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import { canonicalDocument } from './document-search';
import { searchHelpArticles } from './help-articles';
import { containsSensitiveData } from './help-sanitizer';
import {
    extractJsonObject,
    getLearningLlmClient,
    learningLlmModel,
} from './learning-llm';
import { proposeRecipeForCluster } from './recipes/recipe-proposer';

const DEFAULT_MIN_CLUSTER = 1;
const DEFAULT_MAX_DRAFTS = 10;
const MAX_AUTO_DRAFTS_PER_DAY = 20;
const RELATED_ARTICLE_LIMIT = 3;
const PENDING_TITLE_LIMIT = 50;
const AUTO_LEARN_TAG = 'auto-learn';
const PROMPT_VERSION = 'auto-learn-v3';

export interface DraftGenerationResult {
    created: number;
    skipped: number;
    errors: string[];
}

export type DraftOutcome =
    | 'created'
    | 'disabled'
    | 'daily_cap'
    | 'blocked'
    | 'document_lookup'
    | 'covered'
    | 'pending'
    | 'not_guide'
    | 'data_question'
    | 'recipe_proposed'
    | 'sensitive'
    | 'no_decision';

type RelatedArticle = {
    title: string;
    slug: string;
    summary: string;
    bodyExcerpt: string;
};

export type DraftOptions = {
    /** The user marked the assistant's answer as not helpful (thumbs down). */
    disliked?: boolean;
};

const REVISION_TAG = 'revision';
const REVISION_EXCERPT_CHARS = 1500;

type DraftDecision =
    | {
          action: 'draft';
          title: string;
          summary: string;
          bodyMd: string;
          reviseSlug?: string;
      }
    | { action: 'skip'; reason: SkipReason };

type MainDb = ReturnType<typeof getMainPrisma>;

async function readSetting(db: MainDb, key: string): Promise<unknown> {
    try {
        const row = await db.helpSettings.findUnique({ where: { key } });
        return row ? JSON.parse(row.valueJson) : undefined;
    } catch (error) {
        logger.warn('Help auto-learn setting unreadable', {
            module: 'HelpLearning',
            key,
            error,
        });
        return undefined;
    }
}

/** Off only when explicitly set to false. */
async function isAutoLearnEnabled(db: MainDb): Promise<boolean> {
    return (await readSetting(db, 'autoLearnDraftEnabled')) !== false;
}

async function isDailyCapReached(db: MainDb): Promise<boolean> {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const createdToday = await db.helpLearningDraft.count({
        where: {
            tags: { has: AUTO_LEARN_TAG },
            createdAt: { gte: startOfDay },
        },
    });
    return createdToday >= MAX_AUTO_DRAFTS_PER_DAY;
}

/**
 * A cluster is blocked while it has an open or approved draft, or when an
 * admin rejected its draft and nobody has asked again since.
 */
async function hasBlockingDraft(
    db: MainDb,
    cluster: HelpQuestionCluster,
): Promise<boolean> {
    const drafts = await db.helpLearningDraft.findMany({
        where: { clusterId: cluster.id },
        select: { status: true, reviewedAt: true },
    });
    return drafts.some(
        (draft) =>
            draft.status === 'PENDING_REVIEW' ||
            draft.status === 'APPROVED' ||
            (draft.status === 'REJECTED' &&
                draft.reviewedAt !== null &&
                draft.reviewedAt >= cluster.lastSeenAt),
    );
}

function isDocumentLookup(cluster: HelpQuestionCluster): boolean {
    return canonicalDocument(cluster.canonicalQuestion) !== null;
}

function questionSamples(cluster: HelpQuestionCluster): string[] {
    return cluster.sampleQuestions.filter(Boolean).slice(0, 5);
}

async function loadContext(db: MainDb, samples: string[]) {
    const [related, pending] = await Promise.all([
        searchHelpArticles(samples[0] ?? '', undefined, RELATED_ARTICLE_LIMIT),
        db.helpLearningDraft.findMany({
            where: { status: 'PENDING_REVIEW' },
            select: { draftTitle: true },
            orderBy: { createdAt: 'desc' },
            take: PENDING_TITLE_LIMIT,
        }),
    ]);
    return {
        related: related.map(({ title, slug, summary, bodyExcerpt }) => ({
            title,
            slug,
            summary,
            bodyExcerpt,
        })),
        pendingTitles: pending.map((draft) => draft.draftTitle),
    };
}

function formatList(items: string[]): string {
    return items.length
        ? items.map((item) => `- ${item}`).join('\n')
        : '- (tidak ada)';
}

function formatRelated(related: RelatedArticle[], disliked: boolean): string[] {
    return related.map((a) => {
        const head = `${a.title} (slug: ${a.slug}, /support/${a.slug}) — ${a.summary}`;
        if (!disliked) return head;
        const excerpt = a.bodyExcerpt
            .slice(0, REVISION_EXCERPT_CHARS)
            .replace(/\s+/g, ' ');
        return `${head}\n  Isi: ${excerpt}`;
    });
}

const DISLIKED_NOTE = `
CATATAN: pengguna menilai jawaban asisten TIDAK membantu. Jangan pilih "covered" hanya karena judul artikel mirip.
Bila artikel terbit di atas membahas topik ini tetapi kurang jelas, kurang lengkap, atau keliru, pilih:
{"action":"revise","slug":"<slug artikel tersebut>","title":"...","summary":"...","bodyMd":"<artikel lengkap versi perbaikan>"}
`;

function buildPrompt(
    samples: string[],
    related: RelatedArticle[],
    pendingTitles: string[],
    module: string,
    disliked = false,
): string {
    const relatedLines = formatRelated(related, disliked);
    return `Kamu technical writer Polyflow ERP (pabrik plastik). Pengguna bertanya dan asisten tidak menemukan panduan.${disliked ? DISLIKED_NOTE : ''}

Pertanyaan pengguna (sudah disamarkan):
${formatList(samples)}

Modul perkiraan: ${module}

Artikel terbit yang paling mirip:
${formatList(relatedLines)}

Draf yang sedang menunggu review:
${formatList(pendingTitles)}

Putuskan satu:
1. {"action":"skip","reason":"covered"} bila artikel terbit di atas sudah menjawab pertanyaan ini.
2. {"action":"skip","reason":"pending"} bila salah satu draf yang menunggu review sudah membahas topik ini.
3. {"action":"skip","reason":"data_question"} bila ini permintaan angka/rekap data yang bisa dijawab dengan query (misalnya total penjualan bulan ini, stok produk tertentu, output produksi per mesin).
4. {"action":"skip","reason":"not_guide"} bila ini bukan pertanyaan cara pakai/konsep Polyflow maupun rekap data (misalnya cek satu dokumen tertentu, sapaan, atau keluhan).
5. Selain itu: {"action":"draft","title":"...","summary":"...","bodyMd":"..."}.

Aturan draf:
- Bahasa Indonesia santai-profesional; title singkat tanpa tanda kutip; summary satu kalimat.
- bodyMd markdown dengan bagian: ## Kapan dipakai, ## Langkah-langkah, ## Tips, ## Jika ada kendala.
- Jangan mengarang nama menu, tombol, atau status. Pakai hanya yang muncul di artikel terbit di atas; selain itu tulis [PERLU DICEK: <hal yang harus diverifikasi>].
- Jangan menulis nomor dokumen, nama pelanggan/pemasok/karyawan, atau nominal nyata. Pakai [CONTOH].
- Jawab JSON saja.`;
}

const SKIP_REASONS = [
    'covered',
    'pending',
    'not_guide',
    'data_question',
] as const;
type SkipReason = (typeof SKIP_REASONS)[number];

function isSkipReason(value: unknown): value is SkipReason {
    return (SKIP_REASONS as readonly unknown[]).includes(value);
}

export function parseDecision(content: string): DraftDecision | null {
    try {
        const parsed = extractJsonObject(content) as Record<
            string,
            unknown
        > | null;
        if (!parsed) return null;
        if (parsed.action === 'skip' && isSkipReason(parsed.reason)) {
            return { action: 'skip', reason: parsed.reason };
        }
        if (
            typeof parsed.title !== 'string' ||
            typeof parsed.bodyMd !== 'string'
        )
            return null;
        if (!parsed.title.trim() || !parsed.bodyMd.trim()) return null;
        const reviseSlug =
            parsed.action === 'revise' && typeof parsed.slug === 'string'
                ? parsed.slug.trim()
                : undefined;
        return {
            action: 'draft',
            ...(reviseSlug ? { reviseSlug } : {}),
            title: parsed.title.trim().slice(0, 200),
            summary: String(parsed.summary ?? '')
                .trim()
                .slice(0, 500),
            bodyMd: parsed.bodyMd.slice(0, 8000),
        };
    } catch {
        return null;
    }
}

async function requestDecision(
    prompt: string,
    clusterId: string,
): Promise<DraftDecision | null> {
    try {
        const completion = await getLearningLlmClient().chat.completions.create(
            {
                model: learningLlmModel(),
                messages: [
                    {
                        role: 'system',
                        content: 'Kamu technical writer ERP. Jawab JSON saja.',
                    },
                    { role: 'user', content: prompt },
                ],
                temperature: 0.3,
            },
        );
        const content = completion.choices[0]?.message?.content?.trim() || '';
        const decision = parseDecision(content);
        if (!decision) {
            logger.warn(
                'Help auto-learn: model reply was not a valid decision',
                {
                    module: 'HelpLearning',
                    clusterId,
                },
            );
        }
        return decision;
    } catch (error) {
        logger.error('Help auto-learn: model call failed', {
            module: 'HelpLearning',
            clusterId,
            error,
        });
        return null;
    }
}

async function setClusterStatus(
    db: MainDb,
    clusterId: string,
    status: 'DRAFTED' | 'RESOLVED' | 'IGNORED',
) {
    await db.helpQuestionCluster.update({
        where: { id: clusterId },
        data: { status },
    });
}

async function saveDraft(
    db: MainDb,
    cluster: HelpQuestionCluster,
    draft: Extract<DraftDecision, { action: 'draft' }>,
    articleId: string | null,
) {
    await db.helpLearningDraft.create({
        data: {
            clusterId: cluster.id,
            articleId,
            draftTitle: draft.title,
            draftBodyMd: draft.bodyMd,
            summary: draft.summary,
            modules: [cluster.suggestedModule || 'global'],
            tags: articleId ? [AUTO_LEARN_TAG, REVISION_TAG] : [AUTO_LEARN_TAG],
            status: 'PENDING_REVIEW',
            sourceSampleCount: cluster.hitCount,
            modelMeta: JSON.stringify({
                model: process.env.LLM_MODEL || 'unknown',
                promptVersion: PROMPT_VERSION,
                clusterId: cluster.id,
                generatedAt: new Date().toISOString(),
            }),
        },
    });
    await setClusterStatus(db, cluster.id, 'DRAFTED');
}

/** Cheap guards that need no model call. Returns null when drafting may proceed. */
async function precheck(
    db: MainDb,
    cluster: HelpQuestionCluster,
): Promise<DraftOutcome | null> {
    if (await isDailyCapReached(db)) return 'daily_cap';
    if (await hasBlockingDraft(db, cluster)) return 'blocked';
    if (isDocumentLookup(cluster)) {
        await setClusterStatus(db, cluster.id, 'IGNORED');
        return 'document_lookup';
    }
    return null;
}

/** Only a slug the model was shown may be revised; anything else becomes a new draft. */
async function resolveRevisionTarget(
    db: MainDb,
    reviseSlug: string | undefined,
    related: RelatedArticle[],
): Promise<string | null> {
    if (!reviseSlug || !related.some((a) => a.slug === reviseSlug)) return null;
    const article = await db.helpArticle.findUnique({
        where: { slug: reviseSlug },
        select: { id: true },
    });
    return article?.id ?? null;
}

export async function draftForCluster(
    cluster: HelpQuestionCluster,
    options: DraftOptions = {},
): Promise<DraftOutcome> {
    const db = getMainPrisma();
    const blocked = await precheck(db, cluster);
    if (blocked) return blocked;

    const samples = questionSamples(cluster);
    const { related, pendingTitles } = await loadContext(db, samples);
    const prompt = buildPrompt(
        samples,
        related,
        pendingTitles,
        cluster.suggestedModule || 'global',
        options.disliked,
    );
    const decision = await requestDecision(prompt, cluster.id);
    if (!decision) return 'no_decision';

    if (decision.action === 'skip' && decision.reason === 'data_question') {
        return handleDataQuestion(db, cluster);
    }
    if (decision.action === 'skip') {
        await setClusterStatus(
            db,
            cluster.id,
            decision.reason === 'not_guide' ? 'IGNORED' : 'RESOLVED',
        );
        return decision.reason;
    }
    if (
        containsSensitiveData(
            `${decision.title}\n${decision.summary}\n${decision.bodyMd}`,
        )
    ) {
        logger.warn('Help auto-learn: draft held back for sensitive data', {
            module: 'HelpLearning',
            clusterId: cluster.id,
        });
        return 'sensitive';
    }
    const articleId = await resolveRevisionTarget(
        db,
        decision.reviseSlug,
        related,
    );
    await saveDraft(db, cluster, decision, articleId);
    return 'created';
}

/**
 * Data questions get a recipe proposal instead of an article. The cluster
 * stays OPEN only when the daily cap or the model call stopped us.
 */
async function handleDataQuestion(
    db: MainDb,
    cluster: HelpQuestionCluster,
): Promise<DraftOutcome> {
    const outcome = await proposeRecipeForCluster(cluster);
    // Recipe cap is separate from the article cap: keep the cluster OPEN
    // without stopping a backlog sweep of article drafts.
    if (outcome === 'daily_cap') return 'data_question';
    if (outcome === 'no_decision') return 'no_decision';
    await setClusterStatus(
        db,
        cluster.id,
        outcome === 'proposed' || outcome === 'exists' ? 'DRAFTED' : 'IGNORED',
    );
    return outcome === 'proposed' ? 'recipe_proposed' : 'data_question';
}

/** A thumbs-down reopens a topic an existing article was thought to cover. */
function isDraftable(
    status: HelpQuestionCluster['status'],
    options: DraftOptions,
): boolean {
    return (
        status === 'OPEN' ||
        (options.disliked === true && status === 'RESOLVED')
    );
}

/** Fire-and-forget entry point from the chat audit: never throws. */
export async function maybeDraftForClusterId(
    clusterId: string,
    options: DraftOptions = {},
): Promise<DraftOutcome | null> {
    try {
        const db = getMainPrisma();
        if (!(await isAutoLearnEnabled(db))) return 'disabled';
        const cluster = await db.helpQuestionCluster.findUnique({
            where: { id: clusterId },
        });
        if (!cluster || !isDraftable(cluster.status, options)) return null;
        return await draftForCluster(cluster, options);
    } catch (error) {
        logger.error('Help auto-learn draft failed', {
            module: 'HelpLearning',
            clusterId,
            error,
        });
        return null;
    }
}

async function resolveMinClusterSize(
    db: MainDb,
    fallback: number,
): Promise<number> {
    const value = await readSetting(db, 'minClusterSizeForDraft');
    return typeof value === 'number' && value > 0 ? value : fallback;
}

/** Backlog sweep (admin button): drafts open clusters, newest first. */
export async function runLearningDraftJob(
    minClusterSize = DEFAULT_MIN_CLUSTER,
    maxDrafts = DEFAULT_MAX_DRAFTS,
): Promise<DraftGenerationResult> {
    const db = getMainPrisma();
    const result: DraftGenerationResult = {
        created: 0,
        skipped: 0,
        errors: [],
    };
    if (!(await isAutoLearnEnabled(db))) {
        result.errors.push('autoLearnDraftEnabled is OFF — job skipped');
        return result;
    }
    const clusters = await db.helpQuestionCluster.findMany({
        where: {
            status: 'OPEN',
            hitCount: { gte: await resolveMinClusterSize(db, minClusterSize) },
        },
        orderBy: [{ lastSeenAt: 'desc' }],
        take: maxDrafts * 3,
    });
    for (const cluster of clusters) {
        if (result.created >= maxDrafts) break;
        try {
            const outcome = await draftForCluster(cluster);
            if (outcome === 'created' || outcome === 'recipe_proposed')
                result.created++;
            else result.skipped++;
            if (outcome === 'daily_cap') break;
        } catch (error) {
            result.errors.push(
                `${cluster.id}: ${error instanceof Error ? error.message : String(error)}`,
            );
            result.skipped++;
        }
    }
    return result;
}
