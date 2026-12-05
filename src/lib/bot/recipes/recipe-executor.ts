import { Prisma } from '@prisma/client';
import { tenantContext } from '@/lib/core/prisma';
import { isRunningOnQueryDatasource } from '../durable/query-datasource';
import {
    compileRecipeSql,
    parseRecipeParams,
    RECIPE_HARD_MAX_ROWS,
    validateRecipeSql,
    type RecipeParamSpec,
} from './recipe-sql';

const STATEMENT_TIMEOUT_MS = 5_000;
const TRANSACTION_TIMEOUT_MS = 12_000;
const TRANSACTION_MAX_WAIT_MS = 2_000;
const MAX_CELL_CHARS = 300;

export type RecipeRunInput = {
    sqlTemplate: string;
    params: readonly RecipeParamSpec[];
    maxRows: number;
};

export type RecipeRunResult = {
    columns: string[];
    rows: Record<string, string>[];
    truncated: boolean;
};

export class RecipeInputError extends Error {}

/** Render one database value as display text (BigInt, Decimal, Date safe). */
export function formatRecipeCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'bigint') return value.toString();
    if (Prisma.Decimal.isDecimal(value))
        return (value as Prisma.Decimal).toString();
    if (value instanceof Uint8Array) return '[binary]';
    const text =
        typeof value === 'object' ? JSON.stringify(value) : String(value);
    return text.length > MAX_CELL_CHARS
        ? `${text.slice(0, MAX_CELL_CHARS)}…`
        : text;
}

/**
 * Run an approved recipe on the current tenant's read-only query datasource.
 * Fails closed outside runWithQueryDatasource so it can never reach a writer
 * connection, and always inside a READ ONLY transaction with a statement
 * timeout and a hard row cap.
 */
export async function runRecipeQuery(
    recipe: RecipeRunInput,
    rawParams: Record<string, unknown> | undefined,
): Promise<RecipeRunResult> {
    if (!isRunningOnQueryDatasource()) {
        throw new Error('ASSISTANT_RECIPE_REQUIRES_QUERY_DATASOURCE');
    }
    const db = tenantContext.getStore();
    if (!db) throw new Error('ASSISTANT_RECIPE_TENANT_CONTEXT_MISSING');
    const validation = validateRecipeSql(recipe.sqlTemplate, recipe.params);
    if (!validation.ok) throw new Error('ASSISTANT_RECIPE_SQL_INVALID');
    let values;
    try {
        values = parseRecipeParams(recipe.params, rawParams);
    } catch (error) {
        throw new RecipeInputError((error as Error).message);
    }
    const maxRows = Math.min(Math.max(recipe.maxRows, 1), RECIPE_HARD_MAX_ROWS);
    const query = compileRecipeSql(recipe.sqlTemplate, values, maxRows);
    const rows = await db.$transaction(
        async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`;
            return tx.$queryRaw<Record<string, unknown>[]>(query);
        },
        {
            isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
            timeout: TRANSACTION_TIMEOUT_MS,
            maxWait: TRANSACTION_MAX_WAIT_MS,
        },
    );
    const truncated = rows.length > maxRows;
    const kept = rows.slice(0, maxRows);
    const columns = kept.length > 0 ? Object.keys(kept[0]) : [];
    return {
        columns,
        rows: kept.map((row) =>
            Object.fromEntries(
                columns.map((column) => [
                    column,
                    formatRecipeCell(row[column]),
                ]),
            ),
        ),
        truncated,
    };
}
