import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import { requireAuth } from '../auth-checks';
import { requireApiAuth, requireApiRoles } from '../api-auth';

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
vi.mock('@/lib/core/prisma', () => {
    const db = {
        user: { findUnique: vi.fn() },
        userRole: { findMany: vi.fn() },
    };
    return { prisma: db, getMainPrisma: () => db };
});
vi.mock('@/lib/core/tenant', () => ({
    extractSubdomain: () => null,
    resolveTenantContext: vi.fn(async () => ({ type: 'NONE' })),
}));
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('next/navigation', () => ({
    redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT ${url}`);
    }),
}));

const request = { headers: new Headers() };

/** Tiru Prisma: hanya kolom yang di-select yang kembali. */
function storedUser(isActive: boolean) {
    const row: Record<string, unknown> = {
        id: 'u-1',
        role: 'ADMIN',
        isActive,
    };
    vi.mocked(prisma.user.findUnique).mockImplementation((async (args: {
        select: Record<string, boolean>;
    }) =>
        Object.fromEntries(
            Object.entries(row).filter(([key]) => args.select[key]),
        )) as never);
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({
        user: { id: 'u-1', role: 'ADMIN' },
    } as never);
    vi.mocked(prisma.userRole.findMany).mockResolvedValue([]);
});

describe('pengguna nonaktif', () => {
    it('requireAuth mengalihkan ke /logout tanpa query tambahan', async () => {
        storedUser(false);

        await expect(requireAuth()).rejects.toThrow('REDIRECT /logout');
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    });

    it('requireAuth juga menolak bila baru ketemu pada percobaan ulang', async () => {
        vi.mocked(prisma.user.findUnique)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 'u-1', isActive: false } as never);

        await expect(requireAuth()).rejects.toThrow('REDIRECT /logout');
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    });

    it('requireApiAuth menjawab 401', async () => {
        storedUser(false);

        const result = await requireApiAuth(request, ['ADMIN']);

        expect(result.response?.status).toBe(401);
        expect(result.userId).toBe('');
    });

    it('requireApiRoles menjawab 401', async () => {
        storedUser(false);

        const result = await requireApiRoles(['ADMIN']);

        expect(result.response?.status).toBe(401);
        expect(result.userId).toBe('');
    });

    it('pengguna aktif tetap lolos di ketiganya', async () => {
        storedUser(true);

        await expect(requireAuth()).resolves.toMatchObject({
            user: { id: 'u-1' },
        });
        expect((await requireApiAuth(request, ['ADMIN'])).response).toBeNull();
        expect((await requireApiRoles(['ADMIN'])).response).toBeNull();
    });
});
