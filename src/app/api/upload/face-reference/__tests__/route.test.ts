import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { NotFoundError } from '@/lib/errors/errors';
import { logger } from '@/lib/config/logger';

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    resolveTenantContext: vi.fn(),
    mainUser: vi.fn(),
    tenantUser: vi.fn(),
    capture: vi.fn(),
    enroll: vi.fn(),
    /** Konteks tenant tiruan: hanya terisi selama handler berjalan. */
    context: { tenantId: undefined as string | undefined },
}));

vi.mock('next/server', () => ({ NextResponse: Response }));
vi.mock('next/navigation', () => ({
    redirect: vi.fn(),
    unstable_rethrow: (error: unknown) => {
        if ((error as Error).message === 'NEXT_REDIRECT') throw error;
    },
}));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {},
    getMainPrisma: () => ({ user: { findUnique: mocks.mainUser } }),
    getTenantIdFromContext: () => mocks.context.tenantId,
    tenantIdContext: { getStore: () => undefined },
}));
vi.mock('@/lib/core/tenant', () => ({
    resolveTenantContext: mocks.resolveTenantContext,
    withTenantRoute:
        (handler: (req: unknown) => unknown) => async (req: unknown) => {
            const result = await mocks.resolveTenantContext();
            mocks.context.tenantId =
                result.type === 'RESOLVED' ? result.tenantId : undefined;
            try {
                return await handler(req);
            } finally {
                mocks.context.tenantId = undefined;
            }
        },
}));
vi.mock('@/services/auth/central-identity-service', () => ({
    CentralIdentityService: class {},
}));
vi.mock('@/services/hrd/server-face-jobs', () => ({
    captureFaceJobContext: mocks.capture,
}));
vi.mock('@/services/hrd/server-face-reference-service', () => ({
    describeFaceError: (error: Error) => ({ errorName: error.name }),
}));
vi.mock('@/services/hrd/face-enrollment-deps', () => ({
    defaultFaceEnrollmentDeps: { tag: 'deps' },
}));
vi.mock('@/services/hrd/face-enrollment-service', () => ({
    enrollFacePhoto: mocks.enroll,
}));

import { POST } from '../route';

const CONTEXT = { db: { tag: 'db' }, tenantKey: 't1', tenantPrefix: 'acme' };
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
const HEIC = [0, 0, 0, 24, ...Buffer.from('ftypheic')];
const MB = 1024 * 1024;

const jpegFile = (content: number[] = JPEG, type = 'image/jpeg') =>
    new File([new Uint8Array(content)], 'foto.jpg', { type });

function makeRequest(fields: Record<string, string | File | undefined> = {}) {
    const data = new FormData();
    const all = { file: jpegFile(), employeeId: 'emp-1', ...fields };
    for (const [key, value] of Object.entries(all)) {
        if (value !== undefined) data.append(key, value);
    }
    const formData = vi.fn(async () => data);
    const headers = new Headers({ 'x-tenant-subdomain': 'acme' });
    return {
        request: { headers, formData } as unknown as NextRequest,
        formData,
    };
}

const resolved = (activeModules = ['HRD']) => ({
    type: 'RESOLVED',
    tenantId: 't1',
    subdomain: 'acme',
    activeModules,
    tenantDb: { user: { findUnique: mocks.tenantUser } },
});
const session = (role: string, extra: Record<string, unknown> = {}) => ({
    user: { id: 'u1', role, ...extra },
});

async function post(fields?: Record<string, string | File | undefined>) {
    const { request, formData } = makeRequest(fields);
    const response = await POST(request);
    return { response, formData, body: await response.json() };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue(session('HRD'));
    mocks.resolveTenantContext.mockResolvedValue(resolved());
    mocks.tenantUser.mockResolvedValue({ id: 'u1' });
    mocks.capture.mockResolvedValue(CONTEXT);
    mocks.enroll.mockResolvedValue({
        status: 'SAVED',
        removedSelfieReferences: 0,
    });
});

describe('POST /api/upload/face-reference: access', () => {
    const expectDenied = (formData: ReturnType<typeof vi.fn>) => {
        expect(formData).not.toHaveBeenCalled();
        expect(mocks.enroll).not.toHaveBeenCalled();
        expect(mocks.mainUser).not.toHaveBeenCalled();
    };

    it('401 for an anonymous caller', async () => {
        mocks.auth.mockResolvedValue(null);

        const { response, formData } = await post();

        expect(response.status).toBe(401);
        expectDenied(formData);
    });

    it.each(['FINANCE', 'WAREHOUSE', 'PRODUCTION'])(
        '403 for role %s',
        async (role) => {
            mocks.auth.mockResolvedValue(session(role));

            const { response, formData } = await post();

            expect(response.status).toBe(403);
            expectDenied(formData);
        },
    );

    it('403 for a session that belongs to another tenant', async () => {
        mocks.auth.mockResolvedValue(
            session('ADMIN', { tenantId: 't2', tenantSubdomain: 'globex' }),
        );

        const { response, formData } = await post();

        expect(response.status).toBe(403);
        expectDenied(formData);
    });

    it('403 for an unknown tenant, without falling back to the main database', async () => {
        mocks.resolveTenantContext.mockResolvedValue({
            type: 'NOT_FOUND',
            subdomain: 'acme',
        });

        const { response, formData } = await post();

        expect(response.status).toBe(403);
        expectDenied(formData);
    });

    it.each([{ tenantId: 't1' }, { globalAccountId: 'g1' }])(
        '403 for a tenant-bound session on a host without a tenant: %j',
        async (binding) => {
            mocks.auth.mockResolvedValue(session('ADMIN', binding));
            mocks.resolveTenantContext.mockResolvedValue({ type: 'NONE' });
            mocks.mainUser.mockResolvedValue({ id: 'u1' });

            const { response, formData } = await post();

            expect(response.status).toBe(403);
            expect(formData).not.toHaveBeenCalled();
            expect(mocks.enroll).not.toHaveBeenCalled();
        },
    );

    it('keeps a plain main-database session working on a host without a tenant', async () => {
        mocks.resolveTenantContext.mockResolvedValue({ type: 'NONE' });
        mocks.mainUser.mockResolvedValue({ id: 'u1' });

        const { response } = await post();

        expect(response.status).toBe(200);
    });

    it('builds the job context inside the tenant context', async () => {
        const seen: Array<string | undefined> = [];
        mocks.capture.mockImplementation(async () => {
            seen.push(mocks.context.tenantId);
            return CONTEXT;
        });

        await post();

        expect(seen).toEqual(['t1']);
    });

    it('403 when the HRD module is not active', async () => {
        mocks.resolveTenantContext.mockResolvedValue(resolved([]));

        const { response, formData, body } = await post();

        expect(response.status).toBe(403);
        expect(body.error).toContain('HRD');
        expectDenied(formData);
    });

    it.each(['ADMIN', 'HRD'])('200 for role %s', async (role) => {
        mocks.auth.mockResolvedValue(session(role));

        const { response, body } = await post();

        expect(response.status).toBe(200);
        expect(body).toEqual({
            success: true,
            data: { status: 'SAVED', removedSelfieReferences: 0 },
        });
    });
});

describe('POST /api/upload/face-reference: input', () => {
    it('passes the verified bytes, the sniffed type and the session user', async () => {
        await post({ file: jpegFile(JPEG, ''), confirm: 'true' });

        expect(mocks.enroll).toHaveBeenCalledWith({ tag: 'deps' }, CONTEXT, {
            employeeId: 'emp-1',
            bytes: Buffer.from(JPEG),
            contentType: 'image/jpeg',
            userId: 'u1',
            confirm: true,
        });
    });

    it('treats a missing confirm flag as not confirmed', async () => {
        await post();

        expect(mocks.enroll.mock.calls[0][2].confirm).toBe(false);
    });

    it.each([
        ['no file', { file: undefined }],
        ['a text field as file', { file: 'x' }],
        ['no employeeId', { employeeId: undefined }],
        ['a traversal employeeId', { employeeId: '../x' }],
        ['an empty file', { file: jpegFile([]) }],
        ['a text file posing as JPEG', { file: jpegFile([60, 104, 62]) }],
        ['an oversized file', { file: jpegFile(Array(4 * MB + 1).fill(0)) }],
    ])('400 for %s', async (_label, fields) => {
        const { response, body } = await post(fields);

        expect(response.status).toBe(400);
        expect(body.success).toBe(false);
        expect(mocks.enroll).not.toHaveBeenCalled();
    });

    it('400 for HEIC with a clear instruction, even when named .jpg', async () => {
        const { response, body } = await post({ file: jpegFile(HEIC) });

        expect(response.status).toBe(400);
        expect(body.error).toContain('pakai JPG/PNG');
        expect(mocks.enroll).not.toHaveBeenCalled();
    });

    it('404 for an employee that is not in this tenant', async () => {
        mocks.enroll.mockRejectedValue(new NotFoundError('Karyawan aktif'));

        const { response, body } = await post();

        expect(response.status).toBe(404);
        expect(body.error).toBe('Karyawan aktif tidak ditemukan');
    });

    it('500 with a generic message and no error text in the log', async () => {
        mocks.enroll.mockRejectedValue(
            new Error('Invalid prisma call /api/images/secret Budi'),
        );

        const { response, body } = await post();

        expect(response.status).toBe(500);
        expect(JSON.stringify(body)).not.toContain('secret');
        const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
        expect(logged).not.toContain('secret');
        expect(logged).not.toContain('Budi');
    });

    it('rethrows a Next.js redirect signal', async () => {
        mocks.enroll.mockRejectedValue(new Error('NEXT_REDIRECT'));
        const { request } = makeRequest();

        await expect(POST(request)).rejects.toThrow('NEXT_REDIRECT');
    });
});
