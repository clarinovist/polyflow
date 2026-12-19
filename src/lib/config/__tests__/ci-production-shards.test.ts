import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

interface Step { name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown>; 'continue-on-error'?: boolean }
interface Job {
    name: string; needs?: string | string[]; if?: string; permissions?: Record<string, string>;
    strategy?: { 'fail-fast': boolean; matrix: { include: { shard: string; artifact: string }[] } };
    services?: Record<string, unknown>; env?: Record<string, string>; steps: Step[];
}
const require = createRequire(import.meta.url);
const { load } = require('js-yaml') as { load(text: string): Workflow };
interface Workflow {
    on?: Record<string, unknown>;
    permissions?: Record<string, string>;
    concurrency?: { group: string; 'cancel-in-progress': boolean };
    jobs: Record<string, Job>;
}
const push = load(readFileSync('.github/workflows/ci.yml', 'utf8'));
const fullTest = load(readFileSync('.github/workflows/full-test.yml', 'utf8'));
const fullTestText = readFileSync('.github/workflows/full-test.yml', 'utf8');
const movedJobs = ['test-shards', 'test', 'postgres-contract', 'assistant-contract'];
const production = load(readFileSync('.github/workflows/production.yml', 'utf8'));
const namespace = 'test-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.sha }}';
const step = (job: Job, name: string) => job.steps.find(item => item.name === name)!;

describe('Full Test (manual) workflow', () => {
    it('is dispatch-only and cannot publish, deploy or log in to a registry', () => {
        expect(fullTest.on).toEqual({ workflow_dispatch: null });
        expect(fullTest.permissions).toEqual({ contents: 'read' });
        expect(fullTestText).not.toMatch(/packages:\s*write|docker\/login-action|build-push-action|release-\$\{\{/);
        expect(JSON.stringify(fullTest)).not.toMatch(/release-evidence|release-artifact\.cjs/);
    });
    it('never gates a job on a dependency this workflow does not have', () => {
        expect(fullTestText).not.toContain('classify');
        for (const name of ['test-shards', 'postgres-contract', 'assistant-contract', 'feature-contract', 'jev-contract']) {
            expect(fullTest.jobs[name].if, name).toBeUndefined();
        }
    });
    it('owns both coverage shards and the stable merged threshold gate', () => {
        const shards = fullTest.jobs['test-shards'];
        expect(shards.needs).toBeUndefined();
        expect(shards.strategy).toEqual({
            'fail-fast': false,
            matrix: { include: [{ shard: '1/2', artifact: 'shard-1' }, { shard: '2/2', artifact: 'shard-2' }] },
        });
        expect(step(shards, 'Run test shard with coverage').run).toBe('node scripts/ci/benchmark.mjs run shards "$SHARD"');
        const merged = fullTest.jobs.test;
        expect(merged.needs).toBe('test-shards');
        expect(merged.if).toBe('${{ always() }}');
        expect(step(merged, 'Require both test shards').run).toContain('Both test shards must succeed');
        expect(step(merged, 'Run Tests with Coverage').run).toBe('node scripts/ci/benchmark.mjs merge coverage/ci-input');
        expect(merged.steps.map(item => item.name)).not.toContain('Validate Nginx configuration');
        const download = merged.steps.find(item => item.uses?.startsWith('actions/download-artifact'))!;
        expect(download.with).toMatchObject({ pattern: `${namespace}-shard-*`, 'merge-multiple': false });
    });
    it('owns both real PostgreSQL contracts and the JEV provider contract', () => {
        expect(fullTest.jobs['postgres-contract'].services?.postgres).toBeDefined();
        expect(fullTest.jobs['assistant-contract'].services?.postgres).toBeDefined();
        const feature = fullTest.jobs['feature-contract'];
        expect(feature.env).toEqual({ FEATURE_TEST_ADMIN_URL: 'postgresql://postgres:disposable-feature-ci-only@127.0.0.1:55469/postgres' });
        expect(step(feature, 'Start disposable PostgreSQL with pg_stat_statements').run).toContain('-p 127.0.0.1:55469:5432');
        expect(step(feature, 'Start disposable PostgreSQL with pg_stat_statements').run).toContain('shared_preload_libraries=pg_stat_statements');
        expect(step(feature, 'Run feature PostgreSQL contracts and the schema drift guard').run).toBe('bash scripts/ci/run-feature-contracts.sh');
        const jev = fullTest.jobs['jev-contract'];
        expect(step(jev, 'Verify pinned JEV provider contract').run).toBe('node scripts/smoke-assistant-jev.mjs');
        expect(step(jev, 'Verify pinned JEV provider contract').env).toEqual({ SYSTEMONE_API_KEY: '${{ secrets.SYSTEMONE_API_KEY }}' });
    });
    it('fails the status job unless every test job succeeded', () => {
        const status = fullTest.jobs.status;
        expect(status.name).toBe('Full Test Status');
        expect(status.if).toBe('${{ always() }}');
        expect(status.needs).toEqual(['test-shards', 'test', 'postgres-contract', 'assistant-contract', 'feature-contract', 'jev-contract']);
        const run = step(status, 'Require every test job to succeed').run!;
        expect(run).not.toContain('${{');
        const results = (override: Record<string, string>) => Object.fromEntries(
            (status.needs as string[]).map(name => [name, { result: override[name] ?? 'success' }]));
        for (const [override, code] of [[{}, 0], [{ 'postgres-contract': 'failure' }, 1], [{ 'jev-contract': 'skipped' }, 1]] as const) {
            const child = spawnSync('bash', ['-e', '-c', run], { encoding: 'utf8', timeout: 10_000,
                env: { ...process.env, FULL_TEST_NEEDS: JSON.stringify(results(override)) } });
            expect(child.status, child.stdout + child.stderr).toBe(code);
        }
    });
});

describe('Push CI release gates', () => {
    it('runs no test job and keeps only guard, lint/typecheck and the image builds', () => {
        for (const name of movedJobs) expect(push.jobs[name], name).toBeUndefined();
        expect(Object.keys(push.jobs)).toEqual(['classify', 'lint-typecheck', 'build-and-push', 'status']);
        expect(JSON.stringify(push)).not.toMatch(/vitest|Run Tests with Coverage|smoke-assistant-jev|run-postgres-contracts/);
        expect(push.jobs['lint-typecheck'].steps.map(item => item.name)).toContain('Validate Nginx configuration');
    });
    it('owns both immutable image builds', () => {
        const build = push.jobs['build-and-push'];
        expect(build.permissions).toEqual({ contents: 'read', packages: 'write' });
        expect(build.steps.filter(item => item.uses === 'docker/build-push-action@v7')).toHaveLength(2);
        expect(JSON.stringify(build)).toContain('${{ github.sha }}');
    });
    it('never cancels older full evidence when newer pushes arrive', () => {
        expect(push.concurrency).toEqual({
            group: 'ci-${{ github.event_name }}-${{ github.sha }}',
            'cancel-in-progress': false,
        });
    });
    it('publishes evidence only after every Push CI gate is a dependency', () => {
        expect(push.jobs.status.needs).toEqual(['classify', 'lint-typecheck', 'build-and-push']);
        expect(step(push.jobs.status, 'Validate Push CI results').run).toBe('node scripts/ci/changes.mjs push-status');
        const upload = push.jobs.status.steps.find(item => item.uses?.startsWith('actions/upload-artifact'))!;
        expect(upload.with).toMatchObject({
            name: 'release-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.sha }}',
            'if-no-files-found': 'error', 'retention-days': 14,
        });
        expect(push.jobs.status.permissions).toEqual({ contents: 'read', actions: 'read' });
        expect(push.jobs.status.steps.find(item => item.name === 'Pipeline timing report')?.['continue-on-error']).toBe(true);
    });
    it('keeps every heavy gate out of Production Pipeline', () => {
        expect(Object.keys(production.jobs)).not.toEqual(expect.arrayContaining([
            'test-shards', 'test', 'lint', 'build-and-push', 'return-contract', 'assistant-contract',
        ]));
        expect(JSON.stringify(production)).not.toMatch(/npm ci|vitest|build-push-action|Run Tests with Coverage/);
    });
});
