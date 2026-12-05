import { describe, expect, it } from 'vitest';
import { listRecipeQuotedIdentifiers, scanRecipeTableRefs } from '../recipe-sql';

describe('scanRecipeTableRefs', () => {
    it('reports each quoted identifier once', () => {
        const sql = 'SELECT "id" FROM "SalesOrder" a JOIN "SalesOrder" b ON b."id" = a."id"';
        expect(scanRecipeTableRefs(sql).quoted).toEqual(['id', 'SalesOrder']);
        expect(listRecipeQuotedIdentifiers(sql)).toEqual(['id', 'SalesOrder']);
    });

    it('reports unquoted names that directly follow FROM or JOIN', () => {
        const refs = scanRecipeTableRefs('SELECT * FROM "SalesOrder" a JOIN payroll_x p ON true');
        expect(refs.unquotedRelations).toEqual(['payroll_x']);
    });

    it('ignores FROM inside a string literal', () => {
        const refs = scanRecipeTableRefs("SELECT 'from x' FROM \"SalesOrder\"");
        expect(refs.unquotedRelations).toEqual([]);
    });

    it('lists unquoted words in lower case', () => {
        expect(scanRecipeTableRefs('SELECT Count(*) FROM "SalesOrder"').unquotedWords).toContain('count');
    });

    it('reports scanner issues such as comments', () => {
        expect(scanRecipeTableRefs('SELECT 1 -- x').issues.length).toBeGreaterThan(0);
    });
});
