import type {
    AssistantQueryRecipe,
    AssistantQueryRecipeStatus,
    Prisma,
} from '@prisma/client';
import { z } from 'zod';
import { getMainPrisma } from '@/lib/core/prisma';
import { NotFoundError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    createTenantQueryDatasourceResolver,
    runWithQueryDatasource,
} from '../durable/query-datasource';
import { runRecipeQuery, type RecipeRunResult } from './recipe-executor';
import {
    RECIPE_DEFAULT_MAX_ROWS,
    RECIPE_HARD_MAX_ROWS,
    RECIPE_NAME_PATTERN,
    recipeParamsSchema,
    recipeSqlHash,
    validateRecipeSql,
} from './recipe-sql';
import {
    parseStoredParams,
    RECIPE_SENSITIVITIES,
    splitRequiredResources,
} from './recipe-store';

/**
 * Super-admin review flow for query recipes. Callers (server actions) must
 * verify super-admin first; every function here assumes that.
 */

const TEST_RUN_MAX_ROWS = 20;
const MAX_ERROR_CHARS = 300;
const PERSONAL_SENSITIVITIES = new Set(['personal', 'restricted']);

const RESOURCE_PATH_PATTERN = /^\/[a-z0-9/-]{1,100}$/;
const MAX_REQUIRED_RESOURCES = 6;

function canonicalResourceList(value: string): string {
    return splitRequiredResources(value).join(',');
}

function isResourceList(value: string): boolean {
    const paths = value.split(',');
    return (
        paths.length <= MAX_REQUIRED_RESOURCES &&
        paths.every((path) => RESOURCE_PATH_PATTERN.test(path))
    );
}

export const recipeInputSchema = z
    .object({
        name: z
            .string()
            .trim()
            .regex(
                RECIPE_NAME_PATTERN,
                'Nama: huruf kecil, angka, garis bawah (3-61).',
            ),
        title: z.string().trim().min(3).max(150),
        description: z.string().trim().min(10).max(1_000),
        sqlTemplate: z.string().trim().min(10).max(8_000),
        params: recipeParamsSchema,
        requiredResource: z
            .string()
            .trim()
            .transform(canonicalResourceList)
            .refine(
                isResourceList,
                'Resource harus path seperti /sales/orders; beberapa path dipisah koma (maks 6).',
            ),
        sensitivity: z.enum(RECIPE_SENSITIVITIES),
        maxRows: z
            .number()
            .int()
            .min(1)
            .max(RECIPE_HARD_MAX_ROWS)
            .default(RECIPE_DEFAULT_MAX_ROWS),
    })
    .strict();

export type RecipeInput = z.input<typeof recipeInputSchema>;

async function audit(
    userId: string,
    action: string,
    recipeId: string,
    details: string,
) {
    try {
        await logActivity({
            userId,
            action,
            entityType: 'AssistantQueryRecipe',
            entityId: recipeId,
            details,
        });
    } catch {
        /* best effort: review state is already persisted */
    }
}

async function findRecipe(id: string): Promise<AssistantQueryRecipe> {
    const recipe = await getMainPrisma().assistantQueryRecipe.findUnique({
        where: { id },
    });
    if (!recipe) throw new NotFoundError('Resep tidak ditemukan.');
    return recipe;
}

export async function listRecipes(status?: AssistantQueryRecipeStatus) {
    return getMainPrisma().assistantQueryRecipe.findMany({
        where: status ? { status } : {},
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        take: 200,
    });
}

/**
 * Create or edit a recipe. Any edit drops an approval: the recipe goes back
 * to PENDING_REVIEW without a hash, so it cannot run until re-approved.
 */
export async function saveRecipe(raw: unknown, userId: string, id?: string) {
    const parsed = recipeInputSchema.safeParse(raw);
    if (!parsed.success) {
        throw new ValidationError(
            parsed.error.issues.map((issue) => issue.message).join('; '),
        );
    }
    const input = parsed.data;
    const data = {
        name: input.name,
        title: input.title,
        description: input.description,
        sqlTemplate: input.sqlTemplate,
        paramsSchema: input.params as Prisma.InputJsonValue,
        requiredResource: input.requiredResource,
        sensitivity: input.sensitivity,
        maxRows: input.maxRows,
        status: 'PENDING_REVIEW' as const,
        sqlHash: null,
    };
    const db = getMainPrisma();
    const recipe = id
        ? await db.assistantQueryRecipe.update({
              where: { id },
              data: {
                  ...data,
                  version: { increment: 1 },
                  reviewedBy: null,
                  reviewedAt: null,
                  reviewNote: null,
              },
          })
        : await db.assistantQueryRecipe.create({
              data: { ...data, createdBy: userId },
          });
    await audit(
        userId,
        id ? 'ASSISTANT_RECIPE_UPDATED' : 'ASSISTANT_RECIPE_CREATED',
        recipe.id,
        recipe.name,
    );
    return {
        recipe,
        validation: validateRecipeSql(input.sqlTemplate, input.params),
    };
}

export async function approveRecipe(
    id: string,
    userId: string,
    reviewNote?: string,
) {
    const recipe = await findRecipe(id);
    if (recipe.status === 'RETIRED')
        throw new ValidationError(
            'Resep yang dipensiunkan tidak bisa disetujui.',
        );
    const params = parseStoredParams(recipe.paramsSchema);
    if (!params)
        throw new ValidationError(
            'Format parameter resep rusak; simpan ulang resepnya.',
        );
    const validation = validateRecipeSql(recipe.sqlTemplate, params);
    if (!validation.ok) throw new ValidationError(validation.issues.join(' '));
    if (
        validation.touchesPersonalData &&
        !PERSONAL_SENSITIVITIES.has(recipe.sensitivity)
    ) {
        throw new ValidationError(
            'Resep membaca data HRD/payroll; ubah sensitivity menjadi personal sebelum disetujui.',
        );
    }
    const updated = await getMainPrisma().assistantQueryRecipe.update({
        where: { id },
        data: {
            status: 'APPROVED',
            sqlHash: recipeSqlHash(recipe.sqlTemplate, params),
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewNote: reviewNote?.trim() || null,
        },
    });
    await audit(
        userId,
        'ASSISTANT_RECIPE_APPROVED',
        id,
        `${recipe.name} v${recipe.version}`,
    );
    return updated;
}

async function closeRecipe(
    id: string,
    userId: string,
    status: 'REJECTED' | 'RETIRED',
    reviewNote?: string,
) {
    const recipe = await findRecipe(id);
    const updated = await getMainPrisma().assistantQueryRecipe.update({
        where: { id },
        data: {
            status,
            sqlHash: null,
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewNote: reviewNote?.trim() || recipe.reviewNote,
        },
    });
    await audit(userId, `ASSISTANT_RECIPE_${status}`, id, recipe.name);
    return updated;
}

export const rejectRecipe = (id: string, userId: string, note?: string) =>
    closeRecipe(id, userId, 'REJECTED', note);
export const retireRecipe = (id: string, userId: string, note?: string) =>
    closeRecipe(id, userId, 'RETIRED', note);

export type RecipeTestRun =
    | { ok: true; result: RecipeRunResult }
    | { ok: false; error: string };

/**
 * Test-run any recipe (approved or not) on one tenant through the same
 * read-only query role the broker uses; never the writer datasource.
 */
export async function testRunRecipe(
    id: string,
    tenantId: string,
    rawParams: Record<string, unknown>,
    resolveDatasource = createTenantQueryDatasourceResolver(),
): Promise<RecipeTestRun> {
    const recipe = await findRecipe(id);
    const params = parseStoredParams(recipe.paramsSchema);
    if (!params) return { ok: false, error: 'Format parameter resep rusak.' };
    const validation = validateRecipeSql(recipe.sqlTemplate, params);
    if (!validation.ok)
        return { ok: false, error: validation.issues.join(' ') };
    const datasource = await resolveDatasource(tenantId);
    if (!datasource)
        return {
            ok: false,
            error: 'DSN read-only untuk tenant ini belum dikonfigurasi.',
        };
    try {
        const result = await runWithQueryDatasource(datasource, () =>
            runRecipeQuery(
                {
                    sqlTemplate: recipe.sqlTemplate,
                    params,
                    maxRows: Math.min(recipe.maxRows, TEST_RUN_MAX_ROWS),
                },
                rawParams,
            ),
        );
        return { ok: true, result };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Query gagal.';
        return { ok: false, error: message.slice(0, MAX_ERROR_CHARS) };
    }
}

export async function listTenantsForTestRun() {
    return getMainPrisma().tenant.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
    });
}
