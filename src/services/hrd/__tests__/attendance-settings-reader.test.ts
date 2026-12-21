import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { readAttendanceSettings } from '../attendance-settings-reader';

const dbWith = (rows: { key: string; value: string }[]) => {
    const findMany = vi.fn().mockResolvedValue(rows);
    return { db: { appSetting: { findMany } } as unknown as PrismaClient, findMany };
};

describe('readAttendanceSettings', () => {
    it('asks for the /my face verification flag and returns its value', async () => {
        const { db, findMany } = dbWith([
            { key: 'attendance.faceVerifySelfServiceEnabled', value: 'true' },
        ]);

        const settings = await readAttendanceSettings(db);

        expect(findMany.mock.calls[0][0].where.key.in).toContain(
            'attendance.faceVerifySelfServiceEnabled',
        );
        expect(settings['attendance.faceVerifySelfServiceEnabled']).toBe('true');
    });

    it('returns null for keys without a row', async () => {
        const { db } = dbWith([]);

        const settings = await readAttendanceSettings(db);

        expect(settings['attendance.faceVerifySelfServiceEnabled']).toBeNull();
        expect(settings['attendance.faceSuggestEnabled']).toBeNull();
    });

    it('asks for the kiosk geofence mode and returns its value', async () => {
        const { db, findMany } = dbWith([
            { key: 'attendance.kioskGeofenceMode', value: 'observe' },
        ]);

        const settings = await readAttendanceSettings(db);

        expect(findMany.mock.calls[0][0].where.key.in).toContain(
            'attendance.kioskGeofenceMode',
        );
        expect(settings['attendance.kioskGeofenceMode']).toBe('observe');
    });
});
