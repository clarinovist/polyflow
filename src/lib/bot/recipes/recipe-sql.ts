import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * Admin-approved query recipes: static SQL safety checks, parameter DSL and
 * compilation into a bound Prisma.Sql. The SQL is written or reviewed by a
 * super-admin; the model only ever picks a recipe name and supplies values.
 * These checks are a lint on top of the real controls (admin approval, the
 * read-only datasource role and a READ ONLY transaction), not a sandbox.
 */

export const RECIPE_NAME_PATTERN = /^[a-z][a-z0-9_]{2,60}$/;
export const RECIPE_DEFAULT_MAX_ROWS = 50;
export const RECIPE_HARD_MAX_ROWS = 200;
const MAX_SQL_LENGTH = 8_000;
const MAX_PARAMS = 10;
const MAX_STRING_PARAM = 200;
const WIB_OFFSET = '+07:00';

export const RECIPE_PARAM_TYPES = ['date', 'int', 'number', 'string'] as const;

export const recipeParamSpecSchema = z
    .object({
        name: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,40}$/),
        type: z.enum(RECIPE_PARAM_TYPES),
        label: z.string().trim().min(1).max(100),
        required: z.boolean().default(true),
    })
    .strict();

export const recipeParamsSchema = z
    .array(recipeParamSpecSchema)
    .max(MAX_PARAMS);

export type RecipeParamSpec = z.infer<typeof recipeParamSpecSchema>;

/** Statements and clauses a read-only recipe never needs. */
const FORBIDDEN_KEYWORDS = [
    'insert',
    'update',
    'delete',
    'merge',
    'upsert',
    'create',
    'alter',
    'drop',
    'truncate',
    'grant',
    'revoke',
    'copy',
    'vacuum',
    'analyze',
    'reindex',
    'cluster',
    'refresh',
    'comment',
    'lock',
    'listen',
    'notify',
    'unlisten',
    'set',
    'reset',
    'call',
    'do',
    'execute',
    'prepare',
    'deallocate',
    'begin',
    'commit',
    'rollback',
    'savepoint',
    'declare',
    'fetch',
    'move',
    'close',
    'discard',
    'load',
    'into',
    'returning',
    'security',
    'import',
];

/** Function or schema prefixes that reach outside the tenant's business data. */
const FORBIDDEN_IDENTIFIER_PATTERNS = [
    /\bpg_\w*/,
    /\blo_\w*/,
    /\bdblink\w*/,
    /\bset_config\b/,
    /\bcurrent_setting\b/,
    /\binformation_schema\b/,
    /\bquery_to_\w*/,
    /\w*_to_xml\w*/,
    /\bversion\s*\(/,
    /\bfor\s+(update|share|no\s+key|key)\b/,
    // Unicode-escaped identifiers (U&"\0055ser") would hide a denied table.
    /\bu&/,
    // Functions that execute SQL passed as a string literal.
    /\bts_stat\b/,
    /\bcrosstab\w*/,
    /\bconnectby\b/,
];

/** Identity, credentials and platform tables: never readable by a recipe. */
const DENIED_TABLES = new Set([
    'User',
    'UserRole',
    'ApiKey',
    'Tenant',
    'TenantModule',
    'GlobalAccount',
    'TenantMembership',
    'TenantInvitation',
    'CentralIdentityEvent',
    'TenantBackup',
    'TenantAccountRole',
    'TenantRevenueRule',
    'AppSetting',
    'AuditLog',
    'TelegramIdentity',
    'TelegramLinkToken',
    'TelegramUpdateLog',
    'TelegramAssistantLink',
    'TelegramAssistantLinkToken',
    'TelegramAssistantAuditLog',
    'TelegramNotificationPreference',
    'TelegramNotificationLog',
    'TelegramMiniAppSession',
    'TelegramAuditLog',
    'AssistantDurableBinding',
    'AssistantDurableSubmission',
    'AssistantActionProposal',
    'HelpConversation',
    'HelpMessage',
    'HelpToolExecution',
    'HelpInteraction',
    'UsageEvent',
]);

/** HRD/payroll tables: allowed only when the recipe is marked personal. */
const PERSONAL_TABLE_PATTERN =
    /^(Employee\w*|Payroll\w*|Payslip\w*|AttendanceRecord|LeaveRequest|DisciplinaryAction)$/;

export function isDeniedRecipeTable(name: string): boolean {
    return DENIED_TABLES.has(name);
}

export function isPersonalRecipeTable(name: string): boolean {
    return PERSONAL_TABLE_PATTERN.test(name);
}

export type RecipeSqlIssue = string;

type ScanResult = {
    /** SQL with literals and quoted identifiers blanked, lower-cased. */
    code: string;
    quotedIdentifiers: string[];
    placeholders: string[];
    /** Text pieces around placeholders, for Prisma.Sql. */
    strings: string[];
    placeholderOrder: string[];
    issues: RecipeSqlIssue[];
};

function isIdentStart(ch: string | undefined): boolean {
    return !!ch && /[A-Za-z_]/.test(ch);
}

function isIdentChar(ch: string | undefined): boolean {
    return !!ch && /[A-Za-z0-9_]/.test(ch);
}

/**
 * Single pass tokenizer: tracks '...' literals and "..." identifiers, rejects
 * comments, semicolons and dollar quoting, and extracts :name placeholders
 * while leaving ::casts alone.
 */
function scanSql(sql: string): ScanResult {
    const issues: RecipeSqlIssue[] = [];
    const quotedIdentifiers: string[] = [];
    const strings: string[] = [];
    const placeholderOrder: string[] = [];
    let code = '';
    let current = '';
    let i = 0;
    while (i < sql.length) {
        const ch = sql[i];
        const next = sql[i + 1];
        if (ch === "'") {
            let j = i + 1;
            while (j < sql.length) {
                if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
                else if (sql[j] === "'") break;
                else j += 1;
            }
            if (j >= sql.length) issues.push('Literal teks tidak ditutup.');
            current += sql.slice(i, j + 1);
            code += " '' ";
            i = j + 1;
            continue;
        }
        if (ch === '"') {
            const end = sql.indexOf('"', i + 1);
            if (end < 0) {
                issues.push('Identifier berkutip tidak ditutup.');
                break;
            }
            quotedIdentifiers.push(sql.slice(i + 1, end));
            current += sql.slice(i, end + 1);
            code += ' "" ';
            i = end + 1;
            continue;
        }
        if ((ch === '-' && next === '-') || (ch === '/' && next === '*')) {
            issues.push('Komentar SQL tidak diizinkan.');
            i += 2;
            continue;
        }
        if (ch === ';') {
            issues.push('Hanya satu statement; titik koma tidak diizinkan.');
            i += 1;
            continue;
        }
        if (ch === '$') {
            issues.push(
                'Tanda $ (dollar quoting/parameter posisi) tidak diizinkan; pakai :nama.',
            );
            i += 1;
            continue;
        }
        if (ch === ':' && next === ':') {
            current += '::';
            code += '::';
            i += 2;
            continue;
        }
        if (ch === ':' && isIdentStart(next) && !isIdentChar(sql[i - 1])) {
            let j = i + 1;
            while (isIdentChar(sql[j])) j += 1;
            placeholderOrder.push(sql.slice(i + 1, j));
            strings.push(current);
            current = '';
            code += ' ? ';
            i = j;
            continue;
        }
        current += ch;
        code += ch.toLowerCase();
        i += 1;
    }
    strings.push(current);
    return {
        code,
        quotedIdentifiers,
        placeholders: [...new Set(placeholderOrder)],
        strings,
        placeholderOrder,
        issues,
    };
}

export type RecipeSqlValidation = {
    ok: boolean;
    issues: RecipeSqlIssue[];
    /** True when the SQL reads HRD/payroll tables. */
    touchesPersonalData: boolean;
};

export function validateRecipeSql(
    sql: string,
    params: readonly RecipeParamSpec[],
): RecipeSqlValidation {
    const issues: RecipeSqlIssue[] = [];
    const trimmed = sql.trim();
    if (!trimmed)
        return {
            ok: false,
            issues: ['SQL kosong.'],
            touchesPersonalData: false,
        };
    if (trimmed.length > MAX_SQL_LENGTH)
        issues.push(`SQL melebihi ${MAX_SQL_LENGTH} karakter.`);
    const scan = scanSql(trimmed);
    issues.push(...scan.issues);
    if (!/^(select|with)\b/.test(scan.code.trimStart())) {
        issues.push('SQL harus diawali SELECT atau WITH.');
    }
    for (const keyword of FORBIDDEN_KEYWORDS) {
        if (new RegExp(`\\b${keyword}\\b`).test(scan.code)) {
            issues.push(
                `Kata kunci "${keyword.toUpperCase()}" tidak diizinkan.`,
            );
        }
    }
    for (const pattern of FORBIDDEN_IDENTIFIER_PATTERNS) {
        const match = scan.code.match(pattern);
        if (match)
            issues.push(`Fungsi/skema "${match[0].trim()}" tidak diizinkan.`);
    }
    let touchesPersonalData = false;
    for (const identifier of scan.quotedIdentifiers) {
        if (DENIED_TABLES.has(identifier)) {
            issues.push(`Tabel "${identifier}" tidak boleh dibaca resep.`);
        }
        if (PERSONAL_TABLE_PATTERN.test(identifier)) touchesPersonalData = true;
    }
    const declared = new Set(params.map((param) => param.name));
    if (declared.size !== params.length)
        issues.push('Nama parameter duplikat.');
    for (const name of scan.placeholders) {
        if (!declared.has(name))
            issues.push(`Parameter :${name} belum dideklarasikan.`);
    }
    for (const name of declared) {
        if (!scan.placeholders.includes(name)) {
            issues.push(
                `Parameter ${name} dideklarasikan tetapi tidak dipakai.`,
            );
        }
    }
    return {
        ok: issues.length === 0,
        issues: [...new Set(issues)],
        touchesPersonalData,
    };
}

export type RecipeParamValue = string | number | Date | null;

function parseDateParam(value: unknown): Date {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error('harus tanggal YYYY-MM-DD');
    }
    const date = new Date(`${value}T00:00:00${WIB_OFFSET}`);
    if (Number.isNaN(date.getTime())) throw new Error('tanggal tidak valid');
    return date;
}

function parseNumberParam(value: unknown, integer: boolean): number {
    const parsed =
        typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : value;
    if (typeof parsed !== 'number' || !Number.isFinite(parsed))
        throw new Error('harus angka');
    if (integer && !Number.isInteger(parsed))
        throw new Error('harus bilangan bulat');
    return parsed;
}

function parseOneParam(
    spec: RecipeParamSpec,
    value: unknown,
): RecipeParamValue {
    switch (spec.type) {
        case 'date':
            return parseDateParam(value);
        case 'int':
            return parseNumberParam(value, true);
        case 'number':
            return parseNumberParam(value, false);
        case 'string': {
            if (typeof value !== 'string' && typeof value !== 'number')
                throw new Error('harus teks');
            const text = String(value).trim();
            if (text.length > MAX_STRING_PARAM)
                throw new Error(`maksimal ${MAX_STRING_PARAM} karakter`);
            return text;
        }
    }
}

/** Coerce raw values against the declared DSL; dates bind as 00:00 WIB. */
export function parseRecipeParams(
    specs: readonly RecipeParamSpec[],
    raw: Record<string, unknown> | undefined,
): Record<string, RecipeParamValue> {
    const input = raw ?? {};
    const unknownKeys = Object.keys(input).filter(
        (key) => !specs.some((spec) => spec.name === key),
    );
    if (unknownKeys.length > 0)
        throw new Error(`Parameter tidak dikenal: ${unknownKeys.join(', ')}`);
    const values: Record<string, RecipeParamValue> = {};
    for (const spec of specs) {
        const value = input[spec.name];
        if (value === undefined || value === null || value === '') {
            if (spec.required)
                throw new Error(`Parameter ${spec.name} wajib diisi.`);
            values[spec.name] = null;
            continue;
        }
        try {
            values[spec.name] = parseOneParam(spec, value);
        } catch (error) {
            throw new Error(
                `Parameter ${spec.name} ${(error as Error).message}.`,
            );
        }
    }
    return values;
}

/**
 * Wrap the recipe as a subquery with a hard LIMIT (max+1 to detect
 * truncation) and bind every placeholder occurrence as a parameter.
 */
export function compileRecipeSql(
    sql: string,
    values: Record<string, RecipeParamValue>,
    maxRows: number,
): Prisma.Sql {
    const limit =
        Math.min(Math.max(Math.trunc(maxRows), 1), RECIPE_HARD_MAX_ROWS) + 1;
    const scan = scanSql(sql.trim());
    if (scan.issues.length > 0) throw new Error('ASSISTANT_RECIPE_SQL_INVALID');
    const strings = [...scan.strings];
    strings[0] = `SELECT * FROM (${strings[0]}`;
    strings[strings.length - 1] =
        `${strings[strings.length - 1]}) AS recipe_result LIMIT ${limit}`;
    const bound = scan.placeholderOrder.map((name) => {
        if (!(name in values))
            throw new Error('ASSISTANT_RECIPE_PARAM_MISSING');
        return values[name];
    });
    // Prisma exposes only the sql tag at runtime; feed it the split pieces as
    // a template strings array so every value is sent as a bound parameter.
    const template = Object.assign([...strings], { raw: [...strings] });
    return Prisma.sql(template as unknown as TemplateStringsArray, ...bound);
}

/** Fingerprint of what the admin approved; re-checked before every run. */
export function recipeSqlHash(
    sql: string,
    params: readonly RecipeParamSpec[],
): string {
    return createHash('sha256')
        .update(`${sql.trim()}\n${JSON.stringify(params)}`)
        .digest('hex');
}

export type RecipeTableRefs = {
    /** Unique double-quoted identifiers: table or column names. */
    quoted: string[];
    /** Unquoted identifiers, lower-cased the way Postgres folds them. */
    unquotedWords: string[];
    /** Unquoted names that directly follow FROM or JOIN. */
    unquotedRelations: string[];
    issues: RecipeSqlIssue[];
};

/** Table references for derived access; both quoted and unquoted forms are reported. */
export function scanRecipeTableRefs(sql: string): RecipeTableRefs {
    const scan = scanSql(sql.trim());
    const relations = [
        ...scan.code.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_]*)/g),
    ];
    return {
        quoted: [...new Set(scan.quotedIdentifiers)],
        unquotedWords: [...new Set(scan.code.match(/[a-z_][a-z0-9_]*/g) ?? [])],
        unquotedRelations: [...new Set(relations.map((match) => match[1]))],
        issues: scan.issues,
    };
}

export function listRecipeQuotedIdentifiers(sql: string): string[] {
    return scanRecipeTableRefs(sql).quoted;
}
