import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assistantBugReportNotice } from '../bug-report';

const identity = { tenantId: 'tenant-test', userId: 'user-test' };
const response = {
    answer: 'text',
    citations: [],
    disposition: 'ESCALATE' as const,
    safety: { allowed: true },
    conversationId: 'conv-test',
    historySaved: true,
};
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('assistant bug report notice', () => {
    it('shows nothing for answers that are not an allowed escalation', async () => {
        expect(await assistantBugReportNotice({ ...response, disposition: 'NEEDS_CLARIFICATION' }, 'report-test', identity)).toBeUndefined();
        expect(await assistantBugReportNotice({ ...response, safety: { allowed: false } }, 'report-test', identity)).toBeUndefined();
    });

    it('asks the user to keep details when the report was not fully saved', async () => {
        expect(await assistantBugReportNotice(response, null, identity)).toContain('belum tersimpan');
        expect(await assistantBugReportNotice({ ...response, historySaved: false }, 'report-test', identity)).toContain('belum tersimpan');
        expect(await assistantBugReportNotice({ ...response, conversationId: undefined }, 'report-test', identity)).toContain('belum tersimpan');
    });

    it('points to the admin review without sending anything to an external channel', async () => {
        const notice = await assistantBugReportNotice(response, 'report-test', identity);
        expect(notice).toContain('Admin > Help > Conversations');
        expect(notice).not.toMatch(/telegram/i);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
