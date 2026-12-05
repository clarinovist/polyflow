import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../route';

// vitest.setup mocks NextResponse.json as { data, init }.
type Mocked = { data: unknown; init: { headers: Record<string, string> } };

afterEach(() => vi.unstubAllEnvs());

describe('GET /api/version', () => {
    it('returns the running deployment id without caching', () => {
        vi.stubEnv('NEXT_DEPLOYMENT_ID', 'abc123');
        const res = GET() as unknown as Mocked;
        expect(res.data).toEqual({ deploymentId: 'abc123' });
        expect(res.init.headers['Cache-Control']).toBe('no-store');
    });

    it('returns null when no deployment id is configured', () => {
        vi.stubEnv('NEXT_DEPLOYMENT_ID', '');
        expect((GET() as unknown as Mocked).data).toEqual({ deploymentId: null });
    });
});
