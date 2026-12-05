/**
 * Detects a tab that was loaded before the current deploy.
 *
 * With `deploymentId` configured, Next stamps the page's build on
 * `<html data-dpl-id>`. After a deploy, every Server Action of that tab fails
 * because the action IDs changed, so we compare the page's id with the
 * server's and warn before the operator submits anything.
 */
export const VERSION_ENDPOINT = '/api/version';

export function readPageDeploymentId(doc: Document = document): string | null {
    const id = doc.documentElement.dataset.dplId;
    return id ? id : null;
}

export function isDeploymentStale(
    pageId: string | null,
    serverId: string | null,
): boolean {
    return Boolean(pageId && serverId && pageId !== serverId);
}

/** Any failure (offline, expired session redirect, bad JSON) means "unknown". */
export async function fetchServerDeploymentId(
    fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
    try {
        const res = await fetchImpl(VERSION_ENDPOINT, {
            cache: 'no-store',
            credentials: 'same-origin',
        });
        if (!res.ok) return null;
        const body: unknown = await res.json();
        if (!body || typeof body !== 'object') return null;
        const id = (body as { deploymentId?: unknown }).deploymentId;
        return typeof id === 'string' && id.length > 0 ? id : null;
    } catch {
        return null;
    }
}
