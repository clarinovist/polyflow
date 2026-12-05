import type { AssistantQueryRecipe } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { getMainPrisma } from '@/lib/core/prisma';
import { evaluateSystemOne, isAssistantJevEnabled } from '../assistant-jev';
import { createTenantQueryDatasourceResolver } from '../durable/query-datasource';
import { deriveRecipeAccess, type RecipeAccess } from './recipe-access';
import { listTenantsForTestRun, testRunRecipe } from './recipe-admin';
import {
    buildJevQuestions,
    buildJevState,
    buildTestRunParams,
    JEV_QUALITY_KEY,
} from './recipe-auto-review-input';
import type { RecipeRunResult } from './recipe-executor';
import {
    AUTO_LEARN_SOURCE,
    AUTO_REVIEWER,
    AUTO_REVIEW_NOTE_PREFIX,
} from './recipe-review-constants';
import {
    recipeSqlHash,
    validateRecipeSql,
    type RecipeParamSpec,
} from './recipe-sql';
import { parseStoredParams } from './recipe-store';

/**
 * Auto-review gate for model-proposed recipes. Access and sensitivity come
 * only from the tables the SQL reads; JEV judges quality and nothing else.
 * Every failure leaves the row PENDING_REVIEW with a reviewNote, and no error
 * path approves a recipe.
 */

export const AUTO_APPROVE_MIN_PROBABILITY = 0.7;
export const SWEEP_LIMIT = 10;
const MAX_NOTE_CHARS = 400;
const ALLOWED_SENSITIVITIES: readonly string[] = ['normal', 'financial'];

export type AutoReviewOutcome =
    | { status: 'approved'; probability: number }
    | { status: 'pending'; reason: string }
    | { status: 'skipped'; reason: string };

export type RecipeSweepSummary =
    | { status: 'skipped'; reason: string }
    | { status: 'ran'; approved: number; pending: number; skipped: number };

/** retryable: an infrastructure hiccup, so the row is not stamped and the next sweep tries again. */
type GateFailure = { ok: false; reason: string; retryable?: boolean };
type Gate<T> = { ok: true; value: T } | GateFailure;
type ReviewRow = AssistantQueryRecipe;
type AllowedAccess = Extract<RecipeAccess, { ok: true }>;
type StaticRules = { params: RecipeParamSpec[]; access: AllowedAccess };

function failed(reason: string, retryable = false): GateFailure {
    return { ok: false, reason, retryable };
}

const DATASOURCE_MISSING_ERROR = 'DSN read-only';

async function loadAutoLearnPending(id: string): Promise<ReviewRow | null> {
    const row = await getMainPrisma().assistantQueryRecipe.findUnique({
        where: { id },
    });
    if (!row) return null;
    if (row.status !== 'PENDING_REVIEW' || row.source !== AUTO_LEARN_SOURCE) {
        return null;
    }
    return row;
}

function checkStaticRules(row: ReviewRow): Gate<StaticRules> {
    if (!ALLOWED_SENSITIVITIES.includes(row.sensitivity)) {
        return failed(`sensitivity "${row.sensitivity}" perlu ditinjau manual`);
    }
    const params = parseStoredParams(row.paramsSchema);
    if (!params) return failed('format parameter rusak');
    const validation = validateRecipeSql(row.sqlTemplate, params);
    if (!validation.ok) {
        return failed(`validator: ${validation.issues.join(' ')}`);
    }
    const access = deriveRecipeAccess(row.sqlTemplate);
    if (!access.ok) return failed(access.reason);
    const hasUntestableParam = params.some(
        (param) => param.required && param.type !== 'date',
    );
    if (hasUntestableParam) {
        return failed(
            'parameter wajib selain tanggal belum bisa diuji otomatis',
        );
    }
    return { ok: true, value: { params, access } };
}

async function runTestRunOnEveryTenant(
    recipeId: string,
    params: RecipeParamSpec[],
): Promise<Gate<RecipeRunResult[]>> {
    const tenants = await listTenantsForTestRun();
    if (tenants.length === 0)
        return failed('tidak ada tenant aktif untuk uji coba', true);
    const resolveDatasource = createTenantQueryDatasourceResolver();
    const testParams = buildTestRunParams(params, new Date());
    const runs: RecipeRunResult[] = [];
    for (const [index, tenant] of tenants.entries()) {
        const outcome = await testRunRecipe(
            recipeId,
            tenant.id,
            testParams,
            resolveDatasource,
        );
        if (!outcome.ok) {
            return failed(
                `test-run gagal di tenant ${index + 1}: ${outcome.error}`,
                outcome.error.includes(DATASOURCE_MISSING_ERROR),
            );
        }
        runs.push(outcome.result);
    }
    return { ok: true, value: runs };
}

async function judgeWithJev(
    row: ReviewRow,
    params: RecipeParamSpec[],
    runs: RecipeRunResult[],
): Promise<Gate<number>> {
    const result = await evaluateSystemOne({
        state: buildJevState(row, params, runs),
        questions: buildJevQuestions(),
    });
    if (result.status === 'unavailable') {
        return failed(`JEV tidak tersedia (${result.code})`, true);
    }
    const answer = result.data.answers[JEV_QUALITY_KEY];
    if (answer?.type !== 'noul') return failed('JEV tidak memberi jawaban');
    if (answer.noul < AUTO_APPROVE_MIN_PROBABILITY) {
        return failed(
            `JEV p=${answer.noul.toFixed(2)} di bawah ambang ${AUTO_APPROVE_MIN_PROBABILITY}`,
        );
    }
    return { ok: true, value: answer.noul };
}

async function stampPending(
    row: ReviewRow,
    reason: string,
): Promise<AutoReviewOutcome> {
    const note = `${AUTO_REVIEW_NOTE_PREFIX}${reason}`.slice(0, MAX_NOTE_CHARS);
    await getMainPrisma().assistantQueryRecipe.updateMany({
        where: { id: row.id, status: 'PENDING_REVIEW', version: row.version },
        data: { reviewNote: note },
    });
    return { status: 'pending', reason };
}

/** Deterministic failures are stamped; retryable ones stay unstamped for the next sweep. */
function settleFailure(
    row: ReviewRow,
    failure: GateFailure,
): Promise<AutoReviewOutcome> | AutoReviewOutcome {
    if (failure.retryable) return { status: 'pending', reason: failure.reason };
    return stampPending(row, failure.reason);
}

async function applyApproval(
    row: ReviewRow,
    rules: StaticRules,
    probability: number,
    tenantCount: number,
): Promise<AutoReviewOutcome> {
    const result = await getMainPrisma().assistantQueryRecipe.updateMany({
        where: { id: row.id, status: 'PENDING_REVIEW', version: row.version },
        data: {
            status: 'APPROVED',
            requiredResource: rules.access.resources.join(','),
            sensitivity: rules.access.sensitivity,
            sqlHash: recipeSqlHash(row.sqlTemplate, rules.params),
            reviewedBy: AUTO_REVIEWER,
            reviewedAt: new Date(),
            reviewNote: `Disetujui otomatis (JEV p=${probability.toFixed(2)}, test-run ${tenantCount} tenant)`,
        },
    });
    if (result.count !== 1) {
        return { status: 'pending', reason: 'resep diubah saat ditinjau' };
    }
    logger.info('Recipe auto-approved', {
        module: 'HelpLearning',
        action: 'ASSISTANT_RECIPE_AUTO_APPROVED',
        recipeId: row.id,
        probability,
        tenantCount,
    });
    return { status: 'approved', probability };
}

async function reviewRecipe(id: string): Promise<AutoReviewOutcome> {
    const row = await loadAutoLearnPending(id);
    if (!row) {
        return {
            status: 'skipped',
            reason: 'bukan resep usulan model yang menunggu review',
        };
    }
    if (!isAssistantJevEnabled())
        return { status: 'pending', reason: 'JEV nonaktif' };
    const rules = checkStaticRules(row);
    if (!rules.ok) return stampPending(row, rules.reason);
    const runs = await runTestRunOnEveryTenant(row.id, rules.value.params);
    if (!runs.ok) return settleFailure(row, runs);
    const verdict = await judgeWithJev(row, rules.value.params, runs.value);
    if (!verdict.ok) return settleFailure(row, verdict);
    return applyApproval(row, rules.value, verdict.value, runs.value.length);
}

/** Never throws: any failure leaves the recipe pending and is logged. */
export async function autoReviewRecipe(id: string): Promise<AutoReviewOutcome> {
    try {
        return await reviewRecipe(id);
    } catch (error) {
        logger.error('Recipe auto-review failed', {
            module: 'HelpLearning',
            recipeId: id,
            error,
        });
        return {
            status: 'pending',
            reason: 'kesalahan internal saat auto-review',
        };
    }
}

function summarize(outcomes: AutoReviewOutcome[]): RecipeSweepSummary {
    const count = (status: AutoReviewOutcome['status']) =>
        outcomes.filter((outcome) => outcome.status === status).length;
    return {
        status: 'ran',
        approved: count('approved'),
        pending: count('pending'),
        skipped: count('skipped'),
    };
}

/** Judge model-proposed recipes that no previous review has settled, oldest first. */
export async function sweepPendingRecipes(
    limit = SWEEP_LIMIT,
): Promise<RecipeSweepSummary> {
    if (!isAssistantJevEnabled()) {
        return { status: 'skipped', reason: 'JEV nonaktif' };
    }
    const rows = await getMainPrisma().assistantQueryRecipe.findMany({
        where: {
            status: 'PENDING_REVIEW',
            source: AUTO_LEARN_SOURCE,
            OR: [
                { reviewNote: null },
                {
                    NOT: {
                        reviewNote: { startsWith: AUTO_REVIEW_NOTE_PREFIX },
                    },
                },
            ],
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: { id: true },
    });
    const outcomes: AutoReviewOutcome[] = [];
    for (const row of rows) {
        outcomes.push(await autoReviewRecipe(row.id));
    }
    return summarize(outcomes);
}
