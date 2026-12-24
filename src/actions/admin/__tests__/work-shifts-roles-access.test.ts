import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { requireAuth } from '@/lib/tools/auth-checks';
import { logger } from '@/lib/config/logger';
import {
    createWorkShift,
    deleteWorkShift,
    updateWorkShift,
} from '../work-shifts';
import { createJobRole, getJobRoles } from '../roles';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        workShift: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        jobRole: { findMany: vi.fn(), create: vi.fn(), createMany: vi.fn() },
    },
}));

const shiftData = {
    name: 'Shift Uji',
    startTime: '08:00',
    endTime: '16:00',
    status: 'ACTIVE' as never,
};

const shiftWrites: Array<[string, () => Promise<unknown>]> = [
    ['createWorkShift', () => createWorkShift(shiftData)],
    ['updateWorkShift', () => updateWorkShift('s-1', shiftData)],
    ['deleteWorkShift', () => deleteWorkShift('s-1')],
];

function loginAs(role: string) {
    vi.mocked(requireAuth).mockResolvedValue({
        user: { id: 'u-1', role, roles: [role] },
    } as never);
}

function logout() {
    vi.mocked(requireAuth).mockRejectedValue(
        Object.assign(new Error('NEXT_REDIRECT'), {
            digest: 'NEXT_REDIRECT;replace;/login;307;',
        }),
    );
}

function expectNoDbAccess() {
    for (const model of [prisma.workShift, prisma.jobRole]) {
        for (const method of Object.values(model)) {
            expect(method).not.toHaveBeenCalled();
        }
    }
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.workShift.create).mockResolvedValue({ id: 's-1' } as never);
    vi.mocked(prisma.workShift.update).mockResolvedValue({ id: 's-1' } as never);
    vi.mocked(prisma.workShift.delete).mockResolvedValue({ id: 's-1' } as never);
    vi.mocked(prisma.jobRole.findMany).mockResolvedValue([
        { id: 'r-1', name: 'OPERATOR' },
    ] as never);
    vi.mocked(prisma.jobRole.create).mockResolvedValue({ id: 'r-2' } as never);
});

describe('shift kerja', () => {
    it.each(shiftWrites)(
        '%s tanpa login dialihkan, DB tidak disentuh',
        async (_n, run) => {
            logout();

            await expect(run()).rejects.toThrow('NEXT_REDIRECT');

            expectNoDbAccess();
            expect(logger.error).not.toHaveBeenCalled();
        },
    );

    it.each(shiftWrites)('%s menolak peran lain', async (_n, run) => {
        for (const role of ['WAREHOUSE', 'SALES', 'FINANCE']) {
            loginAs(role);

            expect(await run()).toEqual({
                success: false,
                error: expect.stringMatching(/shift/i),
            });
        }
        expectNoDbAccess();
    });

    it.each(shiftWrites)(
        '%s meloloskan HRD, Produksi, PPIC, Admin',
        async (_n, run) => {
            for (const role of ['HRD', 'PRODUCTION', 'PLANNING', 'ADMIN']) {
                loginAs(role);

                expect(await run()).toMatchObject({ success: true });
            }
        },
    );

    it('kegagalan DB tetap dikembalikan sebagai pesan gagal', async () => {
        loginAs('HRD');
        vi.mocked(prisma.workShift.create).mockRejectedValue(new Error('boom'));

        expect(await createWorkShift(shiftData)).toEqual({
            success: false,
            error: 'Failed to create work shift',
        });
        expect(logger.error).toHaveBeenCalledTimes(1);
    });
});

describe('peran pekerjaan', () => {
    it.each([
        ['getJobRoles', () => getJobRoles()],
        ['createJobRole', () => createJobRole('BARU')],
    ])('%s tanpa login dialihkan, DB tidak disentuh', async (_n, run) => {
        logout();

        await expect(run()).rejects.toThrow('NEXT_REDIRECT');

        expectNoDbAccess();
    });

    it('createJobRole menolak peran di luar HRD/Produksi', async () => {
        for (const role of ['PLANNING', 'WAREHOUSE', 'SALES']) {
            loginAs(role);

            expect(await createJobRole('BARU')).toMatchObject({
                success: false,
                code: 'AUTHORIZATION_ERROR',
            });
        }
        expectNoDbAccess();
    });

    it('createJobRole meloloskan HRD, Produksi, Admin', async () => {
        for (const role of ['HRD', 'PRODUCTION', 'ADMIN']) {
            loginAs(role);

            expect(await createJobRole('BARU')).toMatchObject({
                success: true,
            });
        }
    });

    it('getJobRoles terbuka untuk semua pengguna yang login', async () => {
        loginAs('SALES');

        expect(await getJobRoles()).toMatchObject({ success: true });
    });
});
