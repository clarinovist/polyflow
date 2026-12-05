import { describe, expect, it } from 'vitest';
import {
    loadAssistantBrokerRuntimeConfig,
    loadAssistantWorkerRuntimeConfig,
} from '../runtime-config';

const base = {
    ASSISTANT_WORKER_TOKEN: 'w'.repeat(32),
    LLM_BASE_URL: 'https://llm.example.test',
    LLM_API_KEY: 'llm-key',
    LLM_MODEL: 'model-one',
};
const env = (value: Record<string, unknown>) =>
    value as unknown as NodeJS.ProcessEnv;

describe('assistant worker runtime config', () => {
    it('starts with only the base worker settings', () => {
        const runtime = loadAssistantWorkerRuntimeConfig(env(base));
        expect(runtime.ASSISTANT_WORKER_PORT).toBe(3010);
        expect(runtime).not.toHaveProperty('TELEGRAM_ASSISTANT_BOT_TOKEN');
    });

    it('keeps broker routing default-off and validates its paired fields', () => {
        expect(
            loadAssistantWorkerRuntimeConfig(env(base)).ASSISTANT_BROKER_URL,
        ).toBeUndefined();
        expect(
            loadAssistantWorkerRuntimeConfig(
                env({
                    ...base,
                    ASSISTANT_BROKER_URL: 'http://assistant-broker:3020',
                    ASSISTANT_BROKER_TOKEN: 'b'.repeat(32),
                    ASSISTANT_BROKER_ALLOWED_TOOLS:
                        'get_daily_production_output',
                }),
            ),
        ).toMatchObject({
            ASSISTANT_BROKER_URL: 'http://assistant-broker:3020',
            ASSISTANT_BROKER_ALLOWED_TOOLS: 'get_daily_production_output',
        });
        for (const invalid of ['bad tool', 'diagnose_production_blocker']) {
            expect(() =>
                loadAssistantWorkerRuntimeConfig(
                    env({
                        ...base,
                        ASSISTANT_BROKER_ALLOWED_TOOLS: invalid,
                    }),
                ),
            ).toThrow();
        }
    });

    it('requires explicit broker service configuration', () => {
        expect(
            loadAssistantBrokerRuntimeConfig(
                env({
                    ASSISTANT_BROKER_TOKEN: 'b'.repeat(32),
                    ASSISTANT_QUERY_DATABASE_URLS:
                        '{"tenant-one":"postgresql://query:secret@db:5432/tenant_one"}',
                }),
            ),
        ).toMatchObject({
            ASSISTANT_BROKER_PORT: 3020,
            ASSISTANT_BROKER_ALLOWED_TOOLS: 'get_daily_production_output',
        });
        expect(() => loadAssistantBrokerRuntimeConfig(env({}))).toThrow();
        expect(() =>
            loadAssistantBrokerRuntimeConfig(
                env({ ASSISTANT_BROKER_TOKEN: 'b'.repeat(32) }),
            ),
        ).toThrow();
    });
});

describe('broker allowlist schema', () => {
    const base = {
        ASSISTANT_BROKER_TOKEN: 'b'.repeat(32),
        ASSISTANT_QUERY_DATABASE_URLS: '{}',
    } as unknown as NodeJS.ProcessEnv;

    it('accepts the canary and the proposal tool together', () => {
        const config = loadAssistantBrokerRuntimeConfig({
            ...base,
            ASSISTANT_BROKER_ALLOWED_TOOLS:
                'get_daily_production_output, propose_collection_followup',
        });
        expect(config.ASSISTANT_BROKER_ALLOWED_TOOLS).toContain(
            'propose_collection_followup',
        );
    });

    it.each([
        'get_product_stock',
        'propose_collection_followup,get_product_stock',
        'propose_collection_followup,propose_collection_followup',
        ',propose_collection_followup',
    ])('rejects %s', (value) => {
        expect(() =>
            loadAssistantBrokerRuntimeConfig({
                ...base,
                ASSISTANT_BROKER_ALLOWED_TOOLS: value,
            }),
        ).toThrow();
    });
});
