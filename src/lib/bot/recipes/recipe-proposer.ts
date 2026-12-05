import type { HelpQuestionCluster } from '@prisma/client';
import { getMainPrisma } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import { containsSensitiveData } from '../help-sanitizer';
import {
    extractJsonObject,
    getLearningLlmClient,
    learningLlmModel,
} from '../learning-llm';
import { recipeInputSchema } from './recipe-admin';
import { buildRecipeSchemaContext } from './recipe-schema-context';
import { validateRecipeSql } from './recipe-sql';

/**
 * Supervised recipe proposals: when auto-learn sees an unanswered data
 * question, the model drafts a read-only SQL recipe. It is saved as
 * PENDING_REVIEW and can never run until a super-admin test-runs and
 * approves it in /admin/help/recipes.
 */

const MAX_AUTO_RECIPES_PER_DAY = 10;
const APPROVED_LIST_LIMIT = 50;
const PROMPT_VERSION = 'recipe-proposer-v1';

export type RecipeProposalOutcome =
    | 'proposed'
    | 'exists'
    | 'daily_cap'
    | 'skipped'
    | 'invalid'
    | 'sensitive'
    | 'no_decision';

type MainDb = ReturnType<typeof getMainPrisma>;

async function isDailyCapReached(db: MainDb): Promise<boolean> {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const createdToday = await db.assistantQueryRecipe.count({
        where: { source: 'AUTO_LEARN', createdAt: { gte: startOfDay } },
    });
    return createdToday >= MAX_AUTO_RECIPES_PER_DAY;
}

function buildPrompt(
    samples: string[],
    schema: ReturnType<typeof buildRecipeSchemaContext>,
    approved: string[],
): string {
    return `Kamu analis data Polyflow ERP (pabrik plastik, PostgreSQL, satu database per tenant).
Pengguna bertanya soal data dan asisten tidak punya tool untuk menjawabnya. Usulkan SATU resep query read-only yang bisa dipakai ulang.

Pertanyaan (disamarkan):
${samples.map((s) => `- ${s}`).join('\n')}

Resep yang sudah disetujui (jangan duplikasi):
${approved.length ? approved.map((s) => `- ${s}`).join('\n') : '- (belum ada)'}

Semua tabel yang boleh dipakai: ${schema.tables.join(', ')}

Kolom tabel yang paling relevan:
${schema.detail || '(tidak ada yang cocok; jawab skip bila tidak yakin)'}

Aturan SQL:
- Satu statement SELECT atau WITH. Tanpa titik koma, komentar, atau tanda $.
- Nama tabel dan kolom PascalCase/camelCase WAJIB pakai kutip ganda, mis. "SalesOrder"."orderDate".
- Nilai yang berubah-ubah (tanggal, nama, angka) jadi parameter :nama dan dideklarasikan di params.
- Tipe parameter: date (YYYY-MM-DD, jam 00:00 WIB), int, number, string. Pakai rentang tanggal :dari dan :sampai bila relevan.
- Hanya kolom yang tercantum di atas. Agregasikan (SUM/COUNT/GROUP BY) bila pertanyaan meminta total.
- Jangan pakai fungsi sistem (pg_*, dblink, set_config) atau tabel di luar daftar.

Jawab JSON saja, salah satu:
{"action":"skip"} bila tidak bisa dijawab dengan aman dari kolom di atas.
{"action":"recipe","name":"snake_case_pendek","title":"...","description":"Kapan asisten memakai resep ini","sqlTemplate":"SELECT ...","params":[{"name":"dari","type":"date","label":"Tanggal mulai","required":true}],"requiredResource":"/modul/halaman","sensitivity":"normal|financial|personal"}
requiredResource adalah path menu Polyflow yang datanya dibaca, mis. /sales/orders, /finance, /warehouse/inventory, /production/orders.`;
}

async function requestProposal(
    prompt: string,
    clusterId: string,
): Promise<Record<string, unknown> | null> {
    try {
        const completion = await getLearningLlmClient().chat.completions.create(
            {
                model: learningLlmModel(),
                messages: [
                    {
                        role: 'system',
                        content: 'Kamu analis data ERP. Jawab JSON saja.',
                    },
                    { role: 'user', content: prompt },
                ],
                temperature: 0.2,
            },
        );
        const content = completion.choices[0]?.message?.content?.trim() || '';
        const parsed = extractJsonObject(content);
        return parsed && typeof parsed === 'object'
            ? (parsed as Record<string, unknown>)
            : null;
    } catch (error) {
        logger.error('Recipe proposer: model call failed', {
            module: 'HelpLearning',
            clusterId,
            error,
        });
        return null;
    }
}

async function uniqueName(
    db: MainDb,
    name: string,
    clusterId: string,
): Promise<string> {
    const taken = await db.assistantQueryRecipe.findUnique({
        where: { name },
        select: { id: true },
    });
    if (!taken) return name;
    const suffix = clusterId
        .replace(/[^a-z0-9]/gi, '')
        .slice(-5)
        .toLowerCase();
    return `${name.slice(0, 55)}_${suffix}`;
}

export async function proposeRecipeForCluster(
    cluster: HelpQuestionCluster,
): Promise<RecipeProposalOutcome> {
    const db = getMainPrisma();
    if (await isDailyCapReached(db)) return 'daily_cap';
    if (
        await db.assistantQueryRecipe.findFirst({
            where: { clusterId: cluster.id },
            select: { id: true },
        })
    ) {
        return 'exists';
    }
    const samples = cluster.sampleQuestions.filter(Boolean).slice(0, 5);
    const approved = await db.assistantQueryRecipe.findMany({
        where: { status: 'APPROVED' },
        select: { name: true, title: true },
        take: APPROVED_LIST_LIMIT,
    });
    const reply = await requestProposal(
        buildPrompt(
            samples,
            buildRecipeSchemaContext(samples.join(' ')),
            approved.map((r) => `${r.name}: ${r.title}`),
        ),
        cluster.id,
    );
    if (!reply) return 'no_decision';
    if (reply.action !== 'recipe') return 'skipped';

    const parsed = recipeInputSchema.safeParse({
        name: reply.name,
        title: reply.title,
        description: reply.description,
        sqlTemplate: reply.sqlTemplate,
        params: reply.params ?? [],
        requiredResource: reply.requiredResource,
        sensitivity: reply.sensitivity ?? 'normal',
    });
    if (!parsed.success) {
        logger.warn('Recipe proposer: reply failed schema', {
            module: 'HelpLearning',
            clusterId: cluster.id,
        });
        return 'invalid';
    }
    const input = parsed.data;
    if (
        containsSensitiveData(
            `${input.title}\n${input.description}\n${input.sqlTemplate}`,
        )
    )
        return 'sensitive';
    const validation = validateRecipeSql(input.sqlTemplate, input.params);
    const sensitivity =
        validation.touchesPersonalData && input.sensitivity !== 'restricted'
            ? 'personal'
            : input.sensitivity;

    await db.assistantQueryRecipe.create({
        data: {
            name: await uniqueName(db, input.name, cluster.id),
            title: input.title,
            description: input.description,
            sqlTemplate: input.sqlTemplate,
            paramsSchema: input.params,
            requiredResource: input.requiredResource,
            sensitivity,
            maxRows: input.maxRows,
            status: 'PENDING_REVIEW',
            source: 'AUTO_LEARN',
            sourceQuestion: samples[0] ?? null,
            clusterId: cluster.id,
            reviewNote: validation.ok
                ? null
                : `Validator: ${validation.issues.join(' ')}`,
            modelMeta: JSON.stringify({
                model: learningLlmModel(),
                promptVersion: PROMPT_VERSION,
                generatedAt: new Date().toISOString(),
            }),
        },
    });
    return 'proposed';
}
