import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithQueryDatasource } from '../../durable/query-datasource';
import { runRecipeQuery } from '../recipe-executor';

/**
 * Proves the recipe executor's database-side guards on a disposable CI
 * database: values come back bound and formatted, a write-shaped function is
 * refused by the READ ONLY transaction itself, and a slow query is cut off by
 * the statement timeout.
 */

const tenantUrl = process.env.ASSISTANT_TEST_TENANT_A_DATABASE_URL;

function guarded(url: string | undefined): string {
    if (!url) throw new Error('RECIPE_CONTRACT_TEST_URL_REQUIRED');
    const parsed = new URL(url);
    if (parsed.hostname !== '127.0.0.1' || parsed.port !== '55440') {
        throw new Error('RECIPE_CONTRACT_TEST_FORBIDDEN_TARGET');
    }
    return url;
}

const enabled = Boolean(tenantUrl);
const sequence = `recipe_contract_seq_${randomBytes(4).toString('hex')}`;

async function admin(sql: string) {
    const client = new Client({ connectionString: guarded(tenantUrl) });
    await client.connect();
    try {
        await client.query(sql);
    } finally {
        await client.end();
    }
}

beforeAll(async () => {
    if (enabled) await admin(`CREATE SEQUENCE "${sequence}"`);
});

afterAll(async () => {
    if (enabled) await admin(`DROP SEQUENCE IF EXISTS "${sequence}"`);
});

const run = (sqlTemplate: string, params = [] as never[], raw = {}) =>
    runWithQueryDatasource(guarded(tenantUrl), () => runRecipeQuery({ sqlTemplate, params, maxRows: 5 }, raw));

describe.skipIf(!enabled)('recipe executor on disposable PostgreSQL', () => {
    it('binds parameters and formats bigint results', async () => {
        const result = await run(
            'SELECT :n::int + 1 AS hasil, count(*) AS jumlah FROM generate_series(1, 3)',
            [{ name: 'n', type: 'int', label: 'N', required: true }] as never[],
            { n: 41 },
        );
        expect(result.rows).toEqual([{ hasil: '42', jumlah: '3' }]);
    });

    it('maps bound date params and UTC columns onto WIB calendar days', async () => {
        // Columns hold UTC without a zone; 17:00 UTC is already the next WIB day.
        const result = await run(
            "SELECT count(*) FILTER (WHERE (v.t AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta')::date " +
                "BETWEEN (CAST(:dari AS timestamptz) AT TIME ZONE 'Asia/Jakarta')::date " +
                "AND (CAST(:sampai AS timestamptz) AT TIME ZONE 'Asia/Jakarta')::date) AS masuk " +
                "FROM (VALUES (timestamp '2026-10-31 16:59'), (timestamp '2026-10-31 17:00'), " +
                "(timestamp '2026-11-30 16:59'), (timestamp '2026-11-30 17:00')) AS v(t)",
            [
                { name: 'dari', type: 'date', label: 'Dari', required: true },
                { name: 'sampai', type: 'date', label: 'Sampai', required: true },
            ] as never[],
            { dari: '2026-11-01', sampai: '2026-11-30' },
        );
        expect(result.rows).toEqual([{ masuk: '2' }]);
    });

    it('caps rows and reports truncation', async () => {
        const result = await run('SELECT g AS nomor FROM generate_series(1, 20) AS g');
        expect(result.rows).toHaveLength(5);
        expect(result.truncated).toBe(true);
    });

    it('lets PostgreSQL refuse a write-shaped function inside READ ONLY', async () => {
        await expect(run(`SELECT nextval('"${sequence}"') AS n`)).rejects.toThrow(/read-only transaction/i);
    });

    it('cuts off a slow query with the statement timeout', async () => {
        await expect(
            run('SELECT count(*) FROM generate_series(1, 2000000000) AS a'),
        ).rejects.toThrow(/statement timeout|canceling statement/i);
    }, 20_000);
});
