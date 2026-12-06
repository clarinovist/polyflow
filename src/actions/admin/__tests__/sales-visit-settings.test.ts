import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSalesVisitSettings, saveSalesVisitSettings } from '../sales-visit-settings';
import { prisma } from '@/lib/core/prisma';
import { auth } from '@/auth';
import { isTenantAdmin } from '@/lib/auth/roles';
import { revalidatePath } from 'next/cache';

vi.mock('@/auth', () => ({
    auth: vi.fn(),
}));

vi.mock('@/lib/auth/roles', () => ({
    isTenantAdmin: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: any) => fn,
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        appSetting: {
            findMany: vi.fn(),
            upsert: vi.fn(),
        },
        $transaction: vi.fn(),
    },
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

const ADMIN_SESSION = { user: { id: 'admin-1', role: 'TENANT_ADMIN' } };
const NON_ADMIN_MESSAGE = 'Hanya admin yang dapat mengubah pengaturan kunjungan sales.';

function signInAs(isAdmin: boolean) {
    vi.mocked(auth).mockResolvedValue((isAdmin ? ADMIN_SESSION : null) as any);
    vi.mocked(isTenantAdmin).mockReturnValue(isAdmin);
}

const VALID_INPUT = { mode: 'observe' as const, radiusMeters: 150, maxAccuracyMeters: 60 };

describe('sales-visit-settings action', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('getSalesVisitSettings', () => {
        it('rejects a user who is not a tenant admin', async () => {
            signInAs(false);

            const res = await getSalesVisitSettings();

            expect(res.success).toBe(false);
            if (!res.success) expect(res.error).toBe(NON_ADMIN_MESSAGE);
        });

        it('returns enforce with 100 m limits when no rows are stored', async () => {
            signInAs(true);
            vi.mocked(prisma.appSetting.findMany).mockResolvedValue([]);

            const res = await getSalesVisitSettings();

            expect(res).toEqual({
                success: true,
                data: { mode: 'enforce', radiusMeters: 100, maxAccuracyMeters: 100 },
            });
        });

        it('returns the stored values through the shared resolver', async () => {
            signInAs(true);
            vi.mocked(prisma.appSetting.findMany).mockResolvedValue([
                { key: 'sales.visitGeofenceMode', value: 'observe' },
                { key: 'sales.visitGeofenceRadiusMeters', value: '200' },
                { key: 'sales.visitMaxAccuracyMeters', value: '30' },
            ] as any);

            const res = await getSalesVisitSettings();

            expect(res).toEqual({
                success: true,
                data: { mode: 'observe', radiusMeters: 200, maxAccuracyMeters: 30 },
            });
        });
    });

    describe('saveSalesVisitSettings', () => {
        it('rejects a user who is not a tenant admin without writing', async () => {
            signInAs(false);

            const res = await saveSalesVisitSettings(VALID_INPUT);

            expect(res.success).toBe(false);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('rejects an unknown geofence mode', async () => {
            signInAs(true);

            const res = await saveSalesVisitSettings({ ...VALID_INPUT, mode: 'strict' as any });

            expect(res.success).toBe(false);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('rejects a non-positive radius', async () => {
            signInAs(true);

            const res = await saveSalesVisitSettings({ ...VALID_INPUT, radiusMeters: 0 });

            expect(res.success).toBe(false);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('rejects an accuracy limit above the upper bound', async () => {
            signInAs(true);

            const res = await saveSalesVisitSettings({ ...VALID_INPUT, maxAccuracyMeters: 5000 });

            expect(res.success).toBe(false);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it('upserts the three sales visit keys in one transaction and revalidates settings', async () => {
            signInAs(true);
            vi.mocked(prisma.$transaction).mockResolvedValue([] as any);

            const res = await saveSalesVisitSettings(VALID_INPUT);

            expect(res).toEqual({ success: true, data: { success: true } });
            expect(prisma.appSetting.upsert).toHaveBeenCalledTimes(3);
            expect(prisma.appSetting.upsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { key: 'sales.visitGeofenceRadiusMeters' },
                    create: expect.objectContaining({ value: '150', updatedBy: 'admin-1' }),
                }),
            );
            expect(prisma.appSetting.upsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { key: 'sales.visitGeofenceMode' },
                    update: expect.objectContaining({ value: 'observe' }),
                }),
            );
            expect(revalidatePath).toHaveBeenCalledWith('/dashboard/settings');
        });
    });
});
