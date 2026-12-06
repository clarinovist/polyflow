import type { PrismaClient } from '@prisma/client';
import {
    VISIT_GEOFENCE_SETTING_KEYS,
    resolveVisitGeofence,
    type VisitGeofenceConfig,
} from './visit-geofence';

type VisitGeofenceSettingsDb = Pick<PrismaClient, 'appSetting'>;

const VISIT_GEOFENCE_KEYS = Object.values(VISIT_GEOFENCE_SETTING_KEYS);

/** Reads the sales visit geofence settings. Same resolver the check-in and sync paths use. */
export async function readVisitGeofenceConfig(
    db: VisitGeofenceSettingsDb,
): Promise<VisitGeofenceConfig> {
    const rows = await db.appSetting.findMany({
        where: { key: { in: VISIT_GEOFENCE_KEYS } },
        select: { key: true, value: true },
    });
    return resolveVisitGeofence(
        Object.fromEntries(rows.map((row) => [row.key, row.value])),
    );
}
