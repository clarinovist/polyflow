import { describe, expect, it, vi } from 'vitest';
import { loadAssistantBrokerRuntimeConfig } from '../../durable/runtime-config';
import { createPolyflowReadOnlyTools } from '../../durable/tool-adapter';
import { getToolByName } from '../../tool-registry';
import { RUN_APPROVED_QUERY_TOOL } from '../recipe-tool-names';

describe('approved-query tool wiring', () => {
    it('stays out of the shared registry used by the legacy chat path', () => {
        expect(getToolByName(RUN_APPROVED_QUERY_TOOL)).toBeUndefined();
    });

    it('is installed in the durable worker only when the broker runs it', () => {
        const names = (toolNames?: string[]) =>
            createPolyflowReadOnlyTools(
                toolNames ? { broker: { client: { execute: vi.fn() }, toolNames: new Set(toolNames) } } : {},
            ).tools?.map((tool) => tool.name) ?? [];

        expect(names()).not.toContain(RUN_APPROVED_QUERY_TOOL);
        expect(names(['get_daily_production_output'])).not.toContain(RUN_APPROVED_QUERY_TOOL);
        expect(names([RUN_APPROVED_QUERY_TOOL])).toContain(RUN_APPROVED_QUERY_TOOL);
    });

    it('may be added to the broker allowlist', () => {
        const config = loadAssistantBrokerRuntimeConfig({
            ASSISTANT_BROKER_TOKEN: 'b'.repeat(32),
            ASSISTANT_QUERY_DATABASE_URLS: '{}',
            ASSISTANT_BROKER_ALLOWED_TOOLS: `get_daily_production_output,${RUN_APPROVED_QUERY_TOOL}`,
        } as unknown as NodeJS.ProcessEnv);
        expect(config.ASSISTANT_BROKER_ALLOWED_TOOLS).toContain(RUN_APPROVED_QUERY_TOOL);
    });
});
