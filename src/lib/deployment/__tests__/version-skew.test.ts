import { describe, expect, it, vi } from 'vitest';
import {
    fetchServerDeploymentId,
    isDeploymentStale,
} from '../version-skew';

function jsonResponse(body: unknown, ok = true) {
    return { ok, json: async () => body } as Response;
}

describe('isDeploymentStale', () => {
    it('flags a page built from a different deployment', () => {
        expect(isDeploymentStale('aaa', 'bbb')).toBe(true);
    });

    it('stays quiet when ids match or either is unknown', () => {
        expect(isDeploymentStale('aaa', 'aaa')).toBe(false);
        expect(isDeploymentStale(null, 'bbb')).toBe(false);
        expect(isDeploymentStale('aaa', null)).toBe(false);
    });
});

describe('fetchServerDeploymentId', () => {
    it('returns the server deployment id', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ deploymentId: 'bbb' }));
        await expect(fetchServerDeploymentId(fetchImpl)).resolves.toBe('bbb');
        expect(fetchImpl).toHaveBeenCalledWith('/api/version', expect.objectContaining({ cache: 'no-store' }));
    });

    it('treats offline, non-OK, non-JSON and empty answers as unknown', async () => {
        await expect(fetchServerDeploymentId(vi.fn().mockRejectedValue(new TypeError('fetch failed')))).resolves.toBeNull();
        await expect(fetchServerDeploymentId(vi.fn().mockResolvedValue(jsonResponse({}, false)))).resolves.toBeNull();
        const badJson = { ok: true, json: async () => { throw new SyntaxError('html'); } } as unknown as Response;
        await expect(fetchServerDeploymentId(vi.fn().mockResolvedValue(badJson))).resolves.toBeNull();
        await expect(fetchServerDeploymentId(vi.fn().mockResolvedValue(jsonResponse({ deploymentId: null })))).resolves.toBeNull();
    });
});
