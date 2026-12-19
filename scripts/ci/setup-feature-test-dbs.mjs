// Disposable databases for the feature PostgreSQL contracts
// (scripts/ci/run-feature-contracts.sh). One template = full migration history
// (SQL triggers/guards) + the additive part of schema.prisma that no migration
// creates yet, then one database per suite cloned from it.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const prismaCli = require.resolve('prisma/build/index.js');

// CI service container, or the local no-Docker runner (scripts/test-postgres-local.sh).
if (process.env.CI !== 'true' && process.env.POLYFLOW_LOCAL_PG_CONTRACT !== '1')
    throw new Error('This fixture is CI-only (or POLYFLOW_LOCAL_PG_CONTRACT=1 locally)');
const raw = process.env.FEATURE_TEST_ADMIN_URL;
if (!raw) throw new Error('FEATURE_TEST_ADMIN_URL is required');
const adminUrl = new URL(raw);
if (
    !['postgres:', 'postgresql:'].includes(adminUrl.protocol) ||
    adminUrl.hostname !== '127.0.0.1' ||
    adminUrl.port !== '55469' ||
    adminUrl.pathname !== '/postgres' ||
    adminUrl.search
)
    throw new Error('Only the isolated localhost feature-contract cluster is allowed');

const TEMPLATE = 'polyflow_feature_template';
const FROM_TEMPLATE = [
    'polyflow_barter_test',
    'polyflow_barter_test_2',
    'polyflow_recognition_test',
    'polyflow_registry_test',
    'polyflow_return_credit_scope_test',
    'polyflow_rounding_test',
    'polyflow_snapshot_test',
    'polyflow_assistant_test',
    'polyflow_bill_sync_test',
    'polyflow_po_close_test',
    'polyflow_po_close_tenant_test',
    'polyflow_gr_valuation_test',
    'polyflow_so_revision_test',
    'polyflow_reversal_test',
];
// conversation-history creates its own minimal tables.
const EMPTY = ['polyflow_history_test'];
const MARKERS = {
    polyflow_barter_test: [['BarterDisposableMarker', 'barter-integration-disposable']],
    polyflow_barter_test_2: [['BarterDisposableMarker', 'barter-integration-disposable']],
    polyflow_return_credit_scope_test: [
        ['PriceAdjustmentDisposableMarker', 'price-adjustment-synthetic-only'],
        ['ReturnCreditDisposableMarker', 'return-credit-synthetic-only'],
    ],
};
// Re-adding an FK/index the migrations already created under the same name.
const ALREADY_EXISTS = new Set(['42P07', '42710']);
const ADDITIVE = /ADD COLUMN|CREATE TABLE|CREATE TYPE|ADD VALUE/;

const dbUrl = (name) => {
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    return url.toString();
};
const prisma = (args, env = process.env) =>
    execFileSync(process.execPath, [prismaCli, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'] });
const schemaGap = () =>
    prisma(['migrate', 'diff', '--from-url', dbUrl(TEMPLATE), '--to-schema-datamodel', 'prisma/schema.prisma', '--script']);

async function withClient(name, fn) {
    const client = new pg.Client({ connectionString: dbUrl(name) });
    await client.connect();
    try {
        return await fn(client);
    } finally {
        await client.end();
    }
}

async function closeSchemaGap() {
    const statements = schemaGap()
        .split(/;\s*\n/)
        .map((statement) => statement.replace(/^(\s*--[^\n]*\n)+/, '').trim())
        // Keep migration-only FKs/indexes; tests rely on the real constraints.
        .filter((statement) => statement && !/DROP CONSTRAINT|DROP INDEX/.test(statement));
    await withClient(TEMPLATE, async (db) => {
        for (const statement of statements) {
            try {
                await db.query(statement);
            } catch (error) {
                if (!ALREADY_EXISTS.has(error.code)) throw error;
            }
        }
    });
    const remaining = schemaGap().split('\n').filter((line) => ADDITIVE.test(line));
    if (remaining.length) throw new Error(`Template still misses schema objects:\n${remaining.join('\n')}`);
}

await withClient('postgres', async (admin) => {
    // Never drop/reset an existing DB. A collision fails the run.
    await admin.query(`CREATE DATABASE "${TEMPLATE}"`);
});
prisma(['migrate', 'deploy'], { ...process.env, DATABASE_URL: dbUrl(TEMPLATE) });
await closeSchemaGap();
await withClient('postgres', async (admin) => {
    for (const name of FROM_TEMPLATE) await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${TEMPLATE}"`);
    for (const name of EMPTY) await admin.query(`CREATE DATABASE "${name}"`);
});
for (const [name, markers] of Object.entries(MARKERS)) {
    await withClient(name, async (db) => {
        for (const [table, purpose] of markers) {
            await db.query(`CREATE TABLE "${table}" (purpose text NOT NULL)`);
            await db.query(`INSERT INTO "${table}" VALUES ($1)`, [purpose]);
        }
    });
}
console.log('Disposable feature-contract databases are ready.');
