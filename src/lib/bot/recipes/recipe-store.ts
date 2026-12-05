import type { AssistantQueryRecipe } from '@prisma/client';
import { getMainPrisma } from '@/lib/core/prisma';
import type { AssistantUserContext, ToolSensitivity } from '../assistant-types';
import { checkToolAuthorization } from '../tool-authorization';
import type { RecipeRunInput } from './recipe-executor';
import {
    recipeParamsSchema,
    recipeSqlHash,
    type RecipeParamSpec,
} from './recipe-sql';

export const RECIPE_SENSITIVITIES = [
    'normal',
    'financial',
    'personal',
    'restricted',
] as const;
const MAX_APPROVED_RECIPES = 100;

export type ApprovedRecipe = RecipeRunInput & {
    name: string;
    title: string;
    description: string;
    requiredResource: string;
    sensitivity: ToolSensitivity;
};

function isSensitivity(value: string): value is ToolSensitivity {
    return (RECIPE_SENSITIVITIES as readonly string[]).includes(value);
}

/** Parse the stored params DSL; undefined when the row was tampered with. */
export function parseStoredParams(
    value: unknown,
): RecipeParamSpec[] | undefined {
    const parsed = recipeParamsSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
}

/**
 * Turn an APPROVED row into a runnable recipe. Returns undefined unless the
 * SQL + params still match the hash recorded at approval, so a row edited
 * outside the review flow can never run.
 */
export function toApprovedRecipe(
    row: AssistantQueryRecipe,
): ApprovedRecipe | undefined {
    if (row.status !== 'APPROVED' || !row.sqlHash) return undefined;
    const params = parseStoredParams(row.paramsSchema);
    if (!params || !isSensitivity(row.sensitivity)) return undefined;
    if (recipeSqlHash(row.sqlTemplate, params) !== row.sqlHash)
        return undefined;
    return {
        name: row.name,
        title: row.title,
        description: row.description,
        requiredResource: row.requiredResource,
        sensitivity: row.sensitivity,
        sqlTemplate: row.sqlTemplate,
        params,
        maxRows: row.maxRows,
    };
}

export function isRecipeAllowedFor(
    recipe: ApprovedRecipe,
    context: AssistantUserContext,
): boolean {
    return checkToolAuthorization(
        {
            name: recipe.name,
            requiredResources: [recipe.requiredResource],
            sensitivity: recipe.sensitivity,
        },
        context,
    ).allowed;
}

/** Approved, untampered recipes this user may run (always the main DB). */
export async function listApprovedRecipesFor(
    context: AssistantUserContext,
): Promise<ApprovedRecipe[]> {
    const rows = await getMainPrisma().assistantQueryRecipe.findMany({
        where: { status: 'APPROVED' },
        orderBy: { name: 'asc' },
        take: MAX_APPROVED_RECIPES,
    });
    return rows
        .map(toApprovedRecipe)
        .filter(
            (recipe): recipe is ApprovedRecipe =>
                !!recipe && isRecipeAllowedFor(recipe, context),
        );
}
