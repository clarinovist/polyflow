import { sanitizeAssistantJevText, type JevQuestion } from '../assistant-jev';
import type { RecipeRunResult } from './recipe-executor';
import type { RecipeParamSpec } from './recipe-sql';

/**
 * Pure inputs for the auto-review gate: the WIB test-run window and the JEV
 * question. The JEV state carries shape only (column names and row counts),
 * never cell values.
 */

const WIB_TIME_ZONE = 'Asia/Jakarta';
const WIB_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
    timeZone: WIB_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});
const MONTH_START_PARAM = 'dari';
export const JEV_QUALITY_KEY = 'recipe_quality';
const JEV_QUALITY_QUESTION =
    'Apakah SQL ini menjawab pertanyaan pengguna dengan benar: tabel/kolom tepat, filter status & tanggal wajar, agregasi sesuai, tanpa data di luar kebutuhan?';

/** Calendar day in WIB as YYYY-MM-DD. */
export function wibDay(now: Date): string {
    return WIB_DAY_FORMAT.format(now);
}

/** dari = first day of the current WIB month; every other date param = today (WIB). */
export function buildTestRunParams(
    params: readonly RecipeParamSpec[],
    now: Date,
): Record<string, string> {
    const today = wibDay(now);
    const monthStart = `${today.slice(0, 8)}01`;
    const dateParams = params.filter((param) => param.type === 'date');
    return Object.fromEntries(
        dateParams.map((param) => [
            param.name,
            param.name === MONTH_START_PARAM ? monthStart : today,
        ]),
    );
}

export function buildJevQuestions(): Record<string, JevQuestion> {
    return {
        [JEV_QUALITY_KEY]: {
            type: 'noul',
            instructions: JEV_QUALITY_QUESTION,
        },
    };
}

type ReviewedRecipe = {
    title: string;
    description: string;
    sourceQuestion: string | null;
    sqlTemplate: string;
};

export function buildJevState(
    recipe: ReviewedRecipe,
    params: readonly RecipeParamSpec[],
    runs: readonly RecipeRunResult[],
) {
    return {
        question: sanitizeAssistantJevText(
            recipe.sourceQuestion || `${recipe.title}. ${recipe.description}`,
        ),
        title: sanitizeAssistantJevText(recipe.title),
        description: sanitizeAssistantJevText(recipe.description),
        sqlTemplate: recipe.sqlTemplate,
        params: params.map((param) => ({ name: param.name, type: param.type })),
        tenants: runs.map((run, index) => ({
            tenant: index + 1,
            rowCount: run.rows.length,
            columns: run.columns,
        })),
    };
}
