import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import {
    createAndProvisionTenant,
    resetTenantAdminPassword,
    setTenantStatus,
    updateTenant,
    updateTenantModule,
} from '../admin-actions';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('child_process', () => ({ exec: vi.fn(), default: { exec: vi.fn() } }));
vi.mock('pg', () => ({ Client: vi.fn() }));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        tenant: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
        },
        tenantModule: {
            findUnique: vi.fn(),
            create: vi.fn(),
            createMany: vi.fn(),
            update: vi.fn(),
        },
    },
}));

const emptyForm = () => new FormData();

const actions: Array<[string, () => Promise<unknown>]> = [
    ['createAndProvisionTenant', () => createAndProvisionTenant(emptyForm())],
    ['updateTenant', () => updateTenant('t-1', emptyForm())],
    ['setTenantStatus', () => setTenantStatus('t-1', 'SUSPENDED')],
    [
        'resetTenantAdminPassword',
        () => resetTenantAdminPassword('t-1', emptyForm()),
    ],
    [
        'updateTenantModule',
        () => updateTenantModule('t-1', 'PRODUCTION', 'SUSPEND'),
    ],
];

function expectNoDbAccess() {
    for (const model of [prisma.tenant, prisma.tenantModule]) {
        for (const method of Object.values(model)) {
            expect(method).not.toHaveBeenCalled();
        }
    }
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('aksi super admin', () => {
    it.each(actions)('%s menolak pengunjung tanpa login', async (_n, run) => {
        vi.mocked(auth).mockResolvedValue(null as never);

        expect(await run()).toMatchObject({
            success: false,
            code: 'AUTHORIZATION_ERROR',
        });
        expectNoDbAccess();
    });

    it.each(actions)('%s menolak ADMIN tenant', async (_n, run) => {
        vi.mocked(auth).mockResolvedValue({
            user: { id: 'u-1', role: 'ADMIN', isSuperAdmin: false },
        } as never);

        expect(await run()).toMatchObject({
            success: false,
            code: 'AUTHORIZATION_ERROR',
        });
        expectNoDbAccess();
    });

    it.each(actions)('%s meloloskan super admin', async (_n, run) => {
        vi.mocked(auth).mockResolvedValue({
            user: { id: 'u-1', role: 'ADMIN', isSuperAdmin: true },
        } as never);

        const result = (await run()) as { code?: string };

        expect(result.code).not.toBe('AUTHORIZATION_ERROR');
    });
});
