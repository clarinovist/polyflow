'use server';

import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import { withTenant } from '@/lib/core/tenant';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { safeAction, AuthorizationError } from '@/lib/errors/errors';
import { isTenantAdmin } from '@/lib/auth/roles';
import {
    VISIT_GEOFENCE_MODES,
    VISIT_GEOFENCE_SETTING_KEYS,
    type VisitGeofenceConfig,
} from '@/services/sales/visit-geofence';
import { readVisitGeofenceConfig } from '@/services/sales/visit-geofence-settings';

const MAX_RADIUS_METERS = 5000;
const MAX_ACCURACY_LIMIT_METERS = 1000;

const saveSchema = z.object({
    mode: z.enum(VISIT_GEOFENCE_MODES),
    radiusMeters: z
        .number()
        .positive('Radius harus lebih dari 0 m')
        .max(MAX_RADIUS_METERS, `Radius maksimal ${MAX_RADIUS_METERS} m`),
    maxAccuracyMeters: z
        .number()
        .positive('Akurasi maks harus lebih dari 0 m')
        .max(
            MAX_ACCURACY_LIMIT_METERS,
            `Akurasi maks maksimal ${MAX_ACCURACY_LIMIT_METERS} m`,
        ),
});

async function requireAdminId(): Promise<string> {
    const session = await auth();
    if (!session?.user || !isTenantAdmin(session.user)) {
        throw new AuthorizationError(
            'Hanya admin yang dapat mengubah pengaturan kunjungan sales.',
        );
    }
    const id = session.user.id;
    if (!id) throw new AuthorizationError('Sesi tidak valid.');
    return id;
}

function toSettingEntries(config: VisitGeofenceConfig): Record<string, string> {
    return {
        [VISIT_GEOFENCE_SETTING_KEYS.mode]: config.mode,
        [VISIT_GEOFENCE_SETTING_KEYS.radiusMeters]: String(config.radiusMeters),
        [VISIT_GEOFENCE_SETTING_KEYS.maxAccuracyMeters]: String(
            config.maxAccuracyMeters,
        ),
    };
}

export const getSalesVisitSettings = withTenant(
    async function getSalesVisitSettings() {
        return safeAction(async () => {
            await requireAdminId();
            return readVisitGeofenceConfig(prisma);
        });
    },
);

export const saveSalesVisitSettings = withTenant(
    async function saveSalesVisitSettings(input: VisitGeofenceConfig) {
        return safeAction(async () => {
            const adminId = await requireAdminId();
            const parsed = saveSchema.parse(input);
            const entries = toSettingEntries(parsed);

            await prisma.$transaction(
                Object.entries(entries).map(([key, value]) =>
                    prisma.appSetting.upsert({
                        where: { key },
                        create: { key, value, updatedBy: adminId },
                        update: { value, updatedBy: adminId },
                    }),
                ),
            );

            revalidatePath('/dashboard/settings');
            return { success: true };
        });
    },
);
