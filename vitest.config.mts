import { defineConfig } from 'vitest/config';
import path from 'path';

// Vitest only defaults NODE_ENV to 'test' when it is UNSET. An ambient
// NODE_ENV=production exported by the developer's shell leaks in and breaks
// the whole suite in two ways: React 19's production build does not export
// `act` ("React.act is not a function" in every component test), and Vite
// boots in production mode which breaks node-builtin resolution under the
// jsdom environment ("No such built-in module: node:"). Force the test
// environment before anything boots — the suite must never depend on the
// developer's shell.
if (process.env.NODE_ENV !== 'test') {
    (process.env as { NODE_ENV?: string }).NODE_ENV = 'test';
}

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
        alias: {
            'next/server': path.resolve(
                import.meta.dirname,
                './__mocks__/next-server.ts',
            ),
        },
    },
    test: {
        environment: 'node',
        globals: true,
        // Local runs stay light on a shared dev machine (max 4 workers, see
        // resource rules); CI keeps Vitest's default so sharded gates are unchanged.
        ...(process.env.CI ? {} : { maxWorkers: 4 }),
        // Force test build of React et al. If the ambient shell exports
        // NODE_ENV=production, React loads its production bundle which does not
        // export `act` and every component test fails with
        // "React.act is not a function". Tests must never depend on the
        // developer's shell environment.
        env: { NODE_ENV: 'test' },
        setupFiles: ['./vitest.setup.ts'],
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.spec.ts'],
        server: {
            deps: {
                inline: ['next', 'next-auth', '@auth/core'],
            },
        },
        coverage: {
            provider: 'v8',
            // Coverage is measured over the files the test suite actually exercises
            // (the v8 default). We intentionally do NOT set a broad `include` glob:
            // pulling every untested UI/action file into the denominator collapses the
            // ratio to ~17% and turns the threshold into noise instead of a guard.
            // Scope grows organically as new units get their own tests.
            exclude: [
                'src/**/*.test.ts',
                'src/**/*.spec.ts',
                'src/**/__tests__/**',
                'src/**/*.d.ts',
                'src/lib/schemas/**',
                'src/generated/**',
            ],
            // Ratchet guard: baseline (2026-07-27) over tested surface is
            // Stmts 72.65% / Branch 63.35% / Funcs 76.68% / Lines 73.88%.
            // Thresholds sit just below baseline so CI fails on regression while
            // we ratchet up toward the 80% policy target.
            // Policy target: 80% across all metrics.
            thresholds: {
                statements: 71,
                branches: 63,
                functions: 75,
                lines: 72,
            },
        },
    },
});
