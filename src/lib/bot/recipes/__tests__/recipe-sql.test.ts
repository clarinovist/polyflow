import { describe, expect, it } from 'vitest';
import {
    compileRecipeSql,
    parseRecipeParams,
    recipeSqlHash,
    validateRecipeSql,
    type RecipeParamSpec,
} from '../recipe-sql';

const dari: RecipeParamSpec = { name: 'dari', type: 'date', label: 'Dari', required: true };
const sampai: RecipeParamSpec = { name: 'sampai', type: 'date', label: 'Sampai', required: true };

describe('validateRecipeSql', () => {
    it('accepts a parameterised SELECT with casts and literals', () => {
        const sql = `SELECT "status", count(*)::int AS jumlah FROM "SalesOrder"
            WHERE "orderDate" >= :dari AND "orderDate" < :sampai AND "notes" <> ':bukanParam'
            GROUP BY 1`;
        expect(validateRecipeSql(sql, [dari, sampai])).toEqual({ ok: true, issues: [], touchesPersonalData: false });
    });

    it('accepts WITH queries and a repeated placeholder', () => {
        const sql = 'WITH x AS (SELECT * FROM "Invoice" WHERE "invoiceDate" >= :dari) SELECT count(*) FROM x WHERE :dari IS NOT NULL';
        expect(validateRecipeSql(sql, [dari]).ok).toBe(true);
    });

    it.each([
        ['INSERT INTO "Customer" ("id") VALUES (1)', 'harus diawali'],
        ['SELECT 1; DROP TABLE "Customer"', 'titik koma'],
        ['SELECT 1 -- komentar', 'Komentar'],
        ['SELECT 1 /* x */', 'Komentar'],
        ['WITH d AS (DELETE FROM "Customer" RETURNING *) SELECT * FROM d', 'DELETE'],
        ['SELECT pg_sleep(10)', 'pg_sleep'],
        ['SELECT * FROM dblink(\'x\', \'y\')', 'dblink'],
        ['SELECT * INTO baru FROM "Customer"', 'INTO'],
        ['SELECT * FROM "Customer" FOR UPDATE', 'for update'],
        ['SELECT $1', 'Tanda $'],
        ['SELECT query_to_xml(\'select 1\', true, true, \'\')', 'query_to_'],
        ['SELECT * FROM information_schema.tables', 'information_schema'],
        ['SELECT current_setting(\'x\')', 'current_setting'],
        ['SELECT "email" FROM "User"', 'Tabel "User"'],
        ['SELECT * FROM public."ApiKey"', 'Tabel "ApiKey"'],
        ['SELECT * FROM U&"\\0055ser"', 'u&'],
        ['SELECT * FROM ts_stat(\'SELECT 1\')', 'ts_stat'],
        ['SELECT * FROM crosstab(\'SELECT 1\')', 'crosstab'],
        ['SELECT * FROM connectby(\'x\', \'a\', \'b\', \'1\', 0)', 'connectby'],
    ])('rejects %s', (sql, fragment) => {
        const result = validateRecipeSql(sql, []);
        expect(result.ok).toBe(false);
        expect(result.issues.join(' ')).toContain(fragment);
    });

    it('requires declared and used parameters to match', () => {
        expect(validateRecipeSql('SELECT :x', []).issues.join(' ')).toContain(':x belum dideklarasikan');
        expect(validateRecipeSql('SELECT 1', [dari]).issues.join(' ')).toContain('tidak dipakai');
    });

    it('flags HRD/payroll tables as personal data', () => {
        expect(validateRecipeSql('SELECT count(*) FROM "Payslip"', []).touchesPersonalData).toBe(true);
        expect(validateRecipeSql('SELECT count(*) FROM "Product"', []).touchesPersonalData).toBe(false);
    });

    it('does not read keywords inside literals or quoted identifiers', () => {
        expect(validateRecipeSql('SELECT \'delete; drop\' AS x, "updatedAt" FROM "Product"', []).ok).toBe(true);
    });
});

describe('parseRecipeParams', () => {
    it('coerces dates to 00:00 WIB and numbers from strings', () => {
        const values = parseRecipeParams(
            [dari, { name: 'n', type: 'int', label: 'N', required: true }],
            { dari: '2026-11-01', n: '5' },
        );
        expect((values.dari as Date).toISOString()).toBe('2026-10-31T17:00:00.000Z');
        expect(values.n).toBe(5);
    });

    it('rejects missing, unknown and malformed values', () => {
        expect(() => parseRecipeParams([dari], {})).toThrow('wajib');
        expect(() => parseRecipeParams([dari], { dari: '2026-11-01', x: 1 })).toThrow('tidak dikenal');
        expect(() => parseRecipeParams([dari], { dari: '1/11/2026' })).toThrow('YYYY-MM-DD');
        expect(() => parseRecipeParams([{ name: 'n', type: 'int', label: 'N', required: true }], { n: 1.5 })).toThrow(
            'bulat',
        );
    });

    it('keeps optional params as null', () => {
        expect(parseRecipeParams([{ ...dari, required: false }], undefined)).toEqual({ dari: null });
    });
});

describe('compileRecipeSql', () => {
    it('binds every occurrence and wraps with a limit of max+1', () => {
        const sql = compileRecipeSql('SELECT * FROM "Invoice" WHERE "a" >= :dari AND "b"::date >= :dari', { dari: 'X' }, 10);
        expect(sql.text).toBe(
            'SELECT * FROM (SELECT * FROM "Invoice" WHERE "a" >= $1 AND "b"::date >= $2) AS recipe_result LIMIT 11',
        );
        expect(sql.values).toEqual(['X', 'X']);
    });

    it('caps the limit at the hard maximum', () => {
        expect(compileRecipeSql('SELECT 1', {}, 10_000).text).toContain('LIMIT 201');
    });
});

describe('recipeSqlHash', () => {
    it('changes when SQL or params change', () => {
        const base = recipeSqlHash('SELECT :dari', [dari]);
        expect(recipeSqlHash('SELECT :dari ', [dari])).toBe(base);
        expect(recipeSqlHash('SELECT :dari, 1', [dari])).not.toBe(base);
        expect(recipeSqlHash('SELECT :dari', [{ ...dari, type: 'string' }])).not.toBe(base);
    });
});
