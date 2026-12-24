import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import { ProductionExecutionService } from '@/services/production/execution-service';
import { POST } from '../route';

// Mock global di setup tidak membawa status, jadi ditiru di sini.
vi.mock('next/server', () => ({
    NextResponse: {
        json: (body: unknown, init?: { status?: number }) => ({
            body,
            status: init?.status ?? 200,
        }),
    },
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/core/tenant', () => ({
    withTenantRoute: (fn: unknown) => fn,
    resolveTenantContext: vi.fn(async () => ({ type: 'NONE' })),
}));
vi.mock('@/lib/core/prisma', () => {
    const db = {
        user: { findUnique: vi.fn() },
        productionShift: { findFirst: vi.fn() },
    };
    return { prisma: db, getMainPrisma: () => db };
});
vi.mock('@/lib/modules/guard', () => ({
    requireModuleOrNextResponse: vi.fn(async () => null),
}));
vi.mock('@/services/production/execution-service', () => ({
    ProductionExecutionService: { addProductionOutput: vi.fn() },
}));

const post = (headers: Record<string, string> = {}) =>
    (POST as (req: NextRequest) => Promise<Response>)(
        new Request('https://example.test/api/production/daily-report', {
            method: 'POST',
            headers,
            body: JSON.stringify([]),
        }) as NextRequest,
    );

function loginAs(role: string) {
    vi.mocked(auth).mockResolvedValue({
        user: { id: 'u-1', role, roles: [role] },
    } as never);
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('API_SECRET_KEY', 'kunci-uji');
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'u-1',
        isActive: true,
    } as never);
});

afterEach(() => vi.unstubAllEnvs());

describe('POST /api/production/daily-report', () => {
    it('menolak tanpa sesi dan tanpa API key', async () => {
        vi.mocked(auth).mockResolvedValue(null as never);

        expect((await post()).status).toBe(401);
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('menolak SALES', async () => {
        loginAs('SALES');

        expect((await post()).status).toBe(403);
        expect(prisma.productionShift.findFirst).not.toHaveBeenCalled();
        expect(
            ProductionExecutionService.addProductionOutput,
        ).not.toHaveBeenCalled();
    });

    it('menolak pengguna nonaktif', async () => {
        loginAs('PRODUCTION');
        vi.mocked(prisma.user.findUnique).mockResolvedValue({
            id: 'u-1',
            isActive: false,
        } as never);

        expect((await post()).status).toBe(401);
    });

    it.each(['PRODUCTION', 'PLANNING', 'ADMIN'])('meloloskan %s', async (role) => {
        loginAs(role);

        expect((await post()).status).toBe(200);
    });

    it('meloloskan API key tanpa sesi', async () => {
        const response = await post({ authorization: 'Bearer kunci-uji' });

        expect(response.status).toBe(200);
        expect(auth).not.toHaveBeenCalled();
    });
});
