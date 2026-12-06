import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
    class MockNextResponse {
        status: number;
        _body: unknown;
        constructor(body?: unknown, init?: { status?: number }) {
            this._body = body;
            this.status = init?.status ?? 200;
        }
        async json() {
            return this._body;
        }
        static json(body: unknown, init?: { status?: number }) {
            return new MockNextResponse(body, init);
        }
    }
    return { NextResponse: MockNextResponse };
});

vi.mock('@/lib/auth/employee-session', () => ({
    requireEmployeeSession: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({
    resolveTenantContext: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: { usageEvent: { create: vi.fn() } },
}));

import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { resolveTenantContext } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { POST } from '../route';

const EMPLOYEE = { employeeId: 'emp-1', code: 'K001', name: 'Budi' };

function fakeReq(body: unknown) {
    return {
        headers: new Headers(),
        json: async () => {
            if (body instanceof Error) throw body;
            return body;
        },
    } as never;
}

let sessionCounter = 0;
function uniqueSession() {
    sessionCounter += 1;
    return `sess-${sessionCounter}`;
}

describe('/my/api/track', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(requireEmployeeSession).mockResolvedValue(EMPLOYEE);
        vi.mocked(resolveTenantContext).mockResolvedValue({
            type: 'RESOLVED',
            tenantId: 'tenant-a',
            subdomain: 'a',
            tenantDb: {} as never,
            activeModules: [],
        });
        vi.mocked(prisma.usageEvent.create).mockResolvedValue({ id: 'evt' } as never);
    });

    it('401 without a valid employee session (no cookie, inactive, or PIN cleared)', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);
        const res = await POST(fakeReq({ pathname: '/my' }));
        expect(res.status).toBe(401);
        expect(prisma.usageEvent.create).not.toHaveBeenCalled();
    });

    it('401 when the session check itself throws', async () => {
        vi.mocked(requireEmployeeSession).mockRejectedValue(new Error('db down'));
        const res = await POST(fakeReq({ pathname: '/my' }));
        expect(res.status).toBe(401);
    });

    it('403 when the host tenant cannot be resolved', async () => {
        vi.mocked(resolveTenantContext).mockResolvedValue({ type: 'NONE' } as never);
        const res = await POST(fakeReq({ pathname: '/my' }));
        expect(res.status).toBe(403);
        expect(prisma.usageEvent.create).not.toHaveBeenCalled();
    });

    it('403 when the token names another tenant than the host', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({ ...EMPLOYEE, tenantId: 'tenant-b' });
        const res = await POST(fakeReq({ pathname: '/my' }));
        expect(res.status).toBe(403);
        expect(prisma.usageEvent.create).not.toHaveBeenCalled();
    });

    it('400 for invalid JSON, invalid payload, or a path outside the portal', async () => {
        for (const body of [new Error('bad json'), { pathname: '' }, { pathname: '/sales/orders' }, { pathname: '/my/login' }]) {
            const res = await POST(fakeReq(body));
            expect(res.status).toBe(400);
        }
        expect(prisma.usageEvent.create).not.toHaveBeenCalled();
    });

    it('records a portal page view under the emp_ user id in the host tenant', async () => {
        const sessionId = uniqueSession();
        const res = await POST(fakeReq({ pathname: '/my/gaji', sessionId }));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true });
        expect(prisma.usageEvent.create).toHaveBeenCalledWith({
            data: {
                tenantId: 'tenant-a',
                userId: 'emp_emp-1',
                featureKey: 'my.payroll',
                moduleKey: 'my',
                eventType: 'FEATURE_VIEW',
                source: 'EMPLOYEE_PORTAL',
                sessionId,
            },
        });
    });

    it('accepts a token whose tenantId matches the host', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({ ...EMPLOYEE, tenantId: 'tenant-a' });
        const res = await POST(fakeReq({ pathname: '/my', sessionId: uniqueSession() }));
        expect(res.status).toBe(200);
    });

    it('deduplicates a repeat view in the same session', async () => {
        const sessionId = uniqueSession();
        await POST(fakeReq({ pathname: '/my/absensi', sessionId }));
        const res = await POST(fakeReq({ pathname: '/my/absensi', sessionId }));
        expect(await res.json()).toEqual({ success: true, deduplicated: true });
        expect(prisma.usageEvent.create).toHaveBeenCalledTimes(1);
    });

    it('falls back to a default session id when none is sent', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({ ...EMPLOYEE, employeeId: 'emp-default' });
        await POST(fakeReq({ pathname: '/my/produksi' }));
        expect(prisma.usageEvent.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ sessionId: 'session-default', userId: 'emp_emp-default' }),
        });
    });

    it('429 once the employee exceeds the per-minute budget', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({ ...EMPLOYEE, employeeId: 'emp-burst' });
        let last = 0;
        for (let i = 0; i < 61; i++) {
            const res = await POST(fakeReq({ pathname: '/my', sessionId: uniqueSession() }));
            last = res.status;
        }
        expect(last).toBe(429);
    });

    it('500 when the write fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(requireEmployeeSession).mockResolvedValue({ ...EMPLOYEE, employeeId: 'emp-fail' });
        vi.mocked(prisma.usageEvent.create).mockRejectedValue(new Error('db'));
        const res = await POST(fakeReq({ pathname: '/my', sessionId: uniqueSession() }));
        expect(res.status).toBe(500);
    });
});
