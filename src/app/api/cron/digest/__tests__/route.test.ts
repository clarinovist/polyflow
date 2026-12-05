import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
  class MockNextResponse {
    status: number;
    _body: unknown;
    constructor(body?: unknown, init?: { status?: number }) {
      this._body = body;
      this.status = init?.status || 200;
    }
    async text() {
      return String(this._body);
    }
    async json() {
      return typeof this._body === 'string' ? JSON.parse(this._body) : this._body;
    }
    static json(body: unknown, init?: { status?: number }) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

vi.mock('@/lib/core/cron-auth', () => ({
  verifyCronAuth: vi.fn(),
}));

vi.mock('@/lib/findings/findings-cycle', () => ({
  runFindingsCycle: vi.fn(),
}));

import { GET } from '../route';
import { verifyCronAuth } from '@/lib/core/cron-auth';
import { runFindingsCycle } from '@/lib/findings/findings-cycle';

const mockVerifyCronAuth = vi.mocked(verifyCronAuth);
const mockRunFindingsCycle = vi.mocked(runFindingsCycle);

function makeRequest(authHeader?: string): Request {
  return new Request('http://localhost/api/cron/digest', {
    headers: authHeader !== undefined ? { authorization: authHeader } : {},
  });
}

describe('GET /api/cron/digest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRunFindingsCycle.mockResolvedValue({ tenants: [{ tenant: 'tenant-a', mode: 'off' }] });
  });

  it('returns 401 when auth fails', async () => {
    mockVerifyCronAuth.mockReturnValue({ ok: false, status: 401, body: 'Unauthorized' });

    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
    expect(mockRunFindingsCycle).not.toHaveBeenCalled();
  });

  it('runs the findings cycle and reports its result', async () => {
    mockVerifyCronAuth.mockReturnValue({ ok: true });

    const res = await GET(makeRequest('Bearer test'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.findingsCycle).toEqual({ tenants: [{ tenant: 'tenant-a', mode: 'off' }] });
    expect(body).toHaveProperty('executedAt');
    expect(body).not.toHaveProperty('sent');
  });

  it('returns 500 when the findings cycle fails', async () => {
    mockVerifyCronAuth.mockReturnValue({ ok: true });
    mockRunFindingsCycle.mockRejectedValue(new Error('registry down'));

    const res = await GET(makeRequest('Bearer test'));
    expect(res.status).toBe(500);
  });
});
