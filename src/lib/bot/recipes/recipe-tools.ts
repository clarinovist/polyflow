import { z } from 'zod';
import type { AssistantToolDefinition, ToolEvidence } from '../assistant-types';
import { createEvidence } from '../evidence';
import {
    RecipeInputError,
    runRecipeQuery,
    type RecipeRunResult,
} from './recipe-executor';
import { RECIPE_NAME_PATTERN, type RecipeParamSpec } from './recipe-sql';
import { listApprovedRecipesFor, type ApprovedRecipe } from './recipe-store';
import { AUTO_APPROVED_ANSWER_NOTE } from './recipe-review-constants';
import { RUN_APPROVED_QUERY_TOOL } from './recipe-tool-names';

export { RUN_APPROVED_QUERY_TOOL };

const MAX_FACT_CHARS = 2_000;
const TRUNCATED_CONFIDENCE_CAP = 0.75;
const AUTO_APPROVED_CONFIDENCE_CAP = 0.7;

const runApprovedQuerySchema = z
    .object({
        recipe: z
            .string()
            .regex(RECIPE_NAME_PATTERN)
            .optional()
            .describe(
                'Nama resep. Kosongkan untuk melihat daftar resep yang tersedia.',
            ),
        params: z
            .record(
                z.string().max(41),
                z.union([z.string().max(200), z.number()]),
            )
            .optional()
            .describe(
                'Nilai parameter resep, mis. {"dari":"2026-11-01"}. Tanggal YYYY-MM-DD (WIB).',
            ),
    })
    .strict();

function describeParams(params: readonly RecipeParamSpec[]): string {
    if (params.length === 0) return 'tanpa parameter';
    return params
        .map(
            (param) =>
                `${param.name} (${param.type}${param.required ? ', wajib' : ''}: ${param.label})`,
        )
        .join('; ');
}

function clip(text: string): string {
    return text.length > MAX_FACT_CHARS
        ? `${text.slice(0, MAX_FACT_CHARS)}…`
        : text;
}

function catalogEvidence(
    recipes: ApprovedRecipe[],
    note?: string,
): ToolEvidence {
    const header = recipes.length
        ? `${recipes.length} resep query yang disetujui admin tersedia untuk Anda.`
        : 'Belum ada resep query yang disetujui admin untuk akses Anda.';
    return createEvidence({
        summary: note ? `${note} ${header}` : header,
        facts: recipes.map((recipe) => ({
            label: recipe.name,
            value: clip(
                `${recipe.title}: ${recipe.description} Parameter: ${describeParams(recipe.params)}.`,
            ),
        })),
        source: 'tenant-data',
        completeness: note ? 'partial' : 'complete',
    });
}

function resultSummary(
    recipe: ApprovedRecipe,
    result: RecipeRunResult,
): string {
    const rowCount = result.rows.length;
    const base = rowCount
        ? `${recipe.title}: ${rowCount} baris${result.truncated ? ` (dibatasi ${rowCount} baris pertama)` : ''}.`
        : `${recipe.title}: tidak ada data untuk parameter ini.`;
    return recipe.autoApproved ? `${base} ${AUTO_APPROVED_ANSWER_NOTE}` : base;
}

/** Auto-approved answers never exceed the auto cap, which is already below the truncation cap. */
function confidenceCapFor(
    recipe: ApprovedRecipe,
    truncated: boolean,
): ToolEvidence['confidenceCap'] {
    if (recipe.autoApproved) return AUTO_APPROVED_CONFIDENCE_CAP;
    return truncated ? TRUNCATED_CONFIDENCE_CAP : undefined;
}

function resultEvidence(
    recipe: ApprovedRecipe,
    result: RecipeRunResult,
): ToolEvidence {
    return createEvidence({
        summary: resultSummary(recipe, result),
        facts: result.rows.map((row, index) => ({
            label: `Baris ${index + 1}`,
            value: clip(
                result.columns
                    .map((column) => `${column}=${row[column]}`)
                    .join('; '),
            ),
        })),
        source: 'tenant-data',
        completeness: result.truncated ? 'partial' : 'complete',
        confidenceCap: confidenceCapFor(recipe, result.truncated),
    });
}

/**
 * Broker-only: SQL comes from an approved recipe in the main DB, never from
 * the model. Kept out of toolRegistry so the legacy chat path and the local
 * durable path can never expose it; the executor also refuses to run outside
 * the read-only query datasource.
 */
export const runApprovedQueryTool: AssistantToolDefinition = {
    name: RUN_APPROVED_QUERY_TOOL,
    description:
        'Jalankan query data read-only yang sudah disetujui admin (resep). Panggil TANPA recipe dulu untuk melihat daftar resep beserta parameternya, ' +
        'lalu panggil lagi dengan recipe dan params. Pakai hanya bila tidak ada tool khusus yang cocok. Jangan menebak angka bila resep tidak tersedia.',
    requiredResources: [],
    sensitivity: 'normal',
    inputSchema: runApprovedQuerySchema,
    execute: async (raw, context) => {
        if (!context?.userId) throw new Error('Akses resep ditolak.');
        const input = runApprovedQuerySchema.parse(raw);
        const recipes = await listApprovedRecipesFor(context);
        if (!input.recipe) return catalogEvidence(recipes);
        const recipe = recipes.find(
            (candidate) => candidate.name === input.recipe,
        );
        if (!recipe) {
            return catalogEvidence(
                recipes,
                `Resep "${input.recipe}" tidak tersedia untuk Anda.`,
            );
        }
        try {
            return resultEvidence(
                recipe,
                await runRecipeQuery(recipe, input.params),
            );
        } catch (error) {
            if (!(error instanceof RecipeInputError)) throw error;
            return createEvidence({
                summary: `Parameter resep "${recipe.name}" belum benar: ${error.message}`,
                facts: [
                    {
                        label: 'Parameter',
                        value: describeParams(recipe.params),
                    },
                ],
                source: 'tenant-data',
                completeness: 'partial',
            });
        }
    },
};

export const queryRecipeToolRegistry: readonly AssistantToolDefinition[] = [
    runApprovedQueryTool,
];

export function getQueryRecipeToolByName(
    name: string,
): AssistantToolDefinition | undefined {
    return queryRecipeToolRegistry.find((tool) => tool.name === name);
}
