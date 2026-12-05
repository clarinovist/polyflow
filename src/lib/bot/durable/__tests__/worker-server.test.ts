import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    createAssistantWorkerServer,
    listenAssistantWorker,
} from '../worker-server';

const servers: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => {
    await Promise.all(
        servers.splice(0).map(
            (server) =>
                new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
});

function fixtures() {
    const runtime = {
        submit: vi.fn(async (body) => ({
            requestId: body.requestId,
            publicConversationId: 'public-one',
            status: 'queued',
            accepted: true,
        })),
        status: vi.fn(),
        wait: vi.fn(),
        abort: vi.fn(),
    };
    const manager = {
        inspect: vi.fn(async () => ({
            ready: true,
            openHarnesses: 0,
            blockedTasks: 0,
        })),
    };
    return { runtime, manager };
}

const request = {
    protocolVersion: 1,
    requestId: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-one',
    userId: 'user-one',
    channel: 'web',
    question: 'synthetic question',
    workContext: { pathname: '/' },
};

function serverFixture() {
    const fixture = fixtures();
    const server = createAssistantWorkerServer({
        runtime: fixture.runtime as never,
        manager: fixture.manager as never,
        token: 'x'.repeat(32),
    });
    servers.push(server);
    return { fixture, server };
}

describe('assistant worker HTTP boundary', () => {
    it('allows health checks but rejects unauthenticated submissions', async () => {
        const { fixture, server } = serverFixture();
        const { port } = await listenAssistantWorker(server, '127.0.0.1', 0);
        expect(
            await fetch(`http://127.0.0.1:${port}/health/ready`).then((r) =>
                r.json(),
            ),
        ).toMatchObject({ ready: true });
        const response = await fetch(`http://127.0.0.1:${port}/v1/submissions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
        });
        expect(response.status).toBe(401);
        expect(fixture.runtime.submit).not.toHaveBeenCalled();
    });

    it('validates body size and authenticated submission protocol', async () => {
        const { fixture, server } = serverFixture();
        const { port } = await listenAssistantWorker(server, '127.0.0.1', 0);
        const response = await fetch(`http://127.0.0.1:${port}/v1/submissions`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${'x'.repeat(32)}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(request),
        });
        expect(response.status).toBe(202);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(fixture.runtime.submit).toHaveBeenCalledWith(request);

        const tooLarge = await fetch(
            `http://127.0.0.1:${port}/v1/submissions`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${'x'.repeat(32)}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ ...request, question: 'x'.repeat(20_000) }),
            },
        );
        expect(tooLarge.status).toBe(413);
    });

    it('rejects the removed Telegram channels on the submission route', async () => {
        const { fixture, server } = serverFixture();
        const { port } = await listenAssistantWorker(server, '127.0.0.1', 0);
        const headers = {
            Authorization: `Bearer ${'x'.repeat(32)}`,
            'Content-Type': 'application/json',
        };
        const telegram = await fetch(`http://127.0.0.1:${port}/v1/submissions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ ...request, channel: 'telegram' }),
        });
        expect(telegram.status).toBe(400);
        const restricted = await fetch(
            `http://127.0.0.1:${port}/v1/restricted-telegram/submissions`,
            { method: 'POST', headers, body: JSON.stringify(request) },
        );
        expect(restricted.status).toBe(404);
        expect(fixture.runtime.submit).not.toHaveBeenCalled();
    });
});
