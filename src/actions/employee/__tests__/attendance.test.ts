import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock modules before imports
vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
const dbMock = vi.hoisted(() => ({
    employeeFaceEmbedding: {
        findMany: vi.fn(),
        createMany: vi.fn(),
        deleteMany: vi.fn(),
    },
    attendanceRecord: { update: vi.fn() },
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: dbMock,
    getTenantIdFromContext: () => 't1',
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/auth/employee-session', () => ({
    requireEmployeeSession: vi.fn(),
}));
vi.mock('@/services/hrd/attendance-settings-reader', () => ({
    readAttendanceSettings: vi.fn(),
}));
vi.mock('@/lib/api/rate-limit', () => ({
    rateLimit: vi.fn(() => ({ success: true, count: 1, remaining: 9 })),
}));
vi.mock('@/services/hrd/attendance-service', () => ({
    AttendanceService: {
        clockInSelfService: vi.fn(),
        clockOutSelfService: vi.fn(),
        getMyTodayStatus: vi.fn(),
    },
}));
vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));
vi.mock('next/headers', () => ({
    headers: vi.fn(() => Promise.resolve(new Map([['x-forwarded-for', '127.0.0.1']]))),
}));

import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { readAttendanceSettings } from '@/services/hrd/attendance-settings-reader';
import { AttendanceService } from '@/services/hrd/attendance-service';
import { rateLimit } from '@/lib/api/rate-limit';
import { logger } from '@/lib/config/logger';
import { FACE_EMBEDDING_DIM } from '@/lib/face/constants';
import {
    selfServiceClockIn,
    selfServiceClockOut,
    getMyTodayAttendance,
    getMyGeofenceInfo,
    getSelfServiceFaceVerifyEnabled,
} from '../attendance';

describe('selfServiceClockIn', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns error when session is missing', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);

        const result = await selfServiceClockIn('photo-url', {
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe('Unauthorized');
    });

    it('returns error when rate limited', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: false, count: 11, remaining: 0 });

        const result = await selfServiceClockIn('photo-url', {
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(false);
        expect(result.error).toContain('Terlalu banyak');
    });

    it('returns error when self-service is disabled', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: true, count: 1, remaining: 9 });
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'false',
        } as any);

        const result = await selfServiceClockIn('photo-url', {
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(false);
        expect(result.error).toContain('belum diaktifkan');
    });

    it('returns success when clock-in succeeds', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: true, count: 1, remaining: 9 });
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'false',
        } as any);
        vi.mocked(AttendanceService.clockInSelfService).mockResolvedValue({
            id: 'rec-1',
            employeeId: 'emp-1',
            employeeName: 'Budi',
        } as any);

        const result = await selfServiceClockIn('photo-url', {
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(true);
        expect(AttendanceService.clockInSelfService).toHaveBeenCalled();
    });

    it('maps business errors to user-friendly messages', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: true, count: 1, remaining: 9 });
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'false',
        } as any);
        vi.mocked(AttendanceService.clockInSelfService).mockRejectedValue(
            new Error('Lokasi 500m dari kantor (batas 100m)'),
        );

        const result = await selfServiceClockIn('photo-url', {
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(false);
        expect(result.error).toContain('Lokasi');
    });
});

describe('selfServiceClockOut', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns error when session is missing', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);

        const result = await selfServiceClockOut({
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe('Unauthorized');
    });

    it('returns success when clock-out succeeds', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: true, count: 1, remaining: 9 });
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'false',
        } as any);
        vi.mocked(AttendanceService.clockOutSelfService).mockResolvedValue({
            id: 'rec-1',
            employeeId: 'emp-1',
        } as any);

        const result = await selfServiceClockOut({
            latitude: -6.12,
            longitude: 106.12,
            accuracy: 10,
        });

        expect(result.success).toBe(true);
    });
});

describe('getMyTodayAttendance', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns error when session is missing', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);

        const result = await getMyTodayAttendance();

        expect(result.success).toBe(false);
        expect(result.error).toBe('Unauthorized');
    });

    it('returns today status', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(AttendanceService.getMyTodayStatus).mockResolvedValue({
            status: 'NOT_CLOCKED_IN',
            record: null,
            shiftName: 'Pagi',
        });

        const result = await getMyTodayAttendance();

        expect(result.success).toBe(true);
        expect(result.data!.status).toBe('NOT_CLOCKED_IN');
    });
});

describe('getMyGeofenceInfo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns error when session is missing', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);

        const result = await getMyGeofenceInfo();

        expect(result.success).toBe(false);
        expect(result.error).toBe('Unauthorized');
    });

    it('returns null geofence and configInvalid=false when geofence disabled', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'false',
        } as any);

        const result = await getMyGeofenceInfo();

        expect(result.success).toBe(true);
        expect(result.data!.geofence).toBeNull();
        expect(result.data!.configInvalid).toBe(false);
        expect(result.data!.selfServiceEnabled).toBe(true);
    });

    it('returns configInvalid=true when geofenceEnabled but latitude empty', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '',
            'attendance.longitude': '106.12',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        } as any);

        const result = await getMyGeofenceInfo();

        expect(result.success).toBe(true);
        expect(result.data!.geofence).toBeNull();
        expect(result.data!.configInvalid).toBe(true);
    });

    it('returns valid geofence config when all values present', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '-6.123456',
            'attendance.longitude': '106.654321',
            'attendance.radiusMeters': '150',
            'attendance.maxAccuracyMeters': '75',
        } as any);

        const result = await getMyGeofenceInfo();

        expect(result.success).toBe(true);
        expect(result.data!.geofence).not.toBeNull();
        expect(result.data!.geofence!.latitude).toBeCloseTo(-6.123456, 4);
        expect(result.data!.geofence!.longitude).toBeCloseTo(106.654321, 4);
        expect(result.data!.geofence!.radiusMeters).toBe(150);
        expect(result.data!.configInvalid).toBe(false);
        expect(result.data!.selfServiceEnabled).toBe(true);
    });

    it('returns only selfServiceEnabled, geofence, configInvalid fields on success', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.selfServiceEnabled': 'false',
            'attendance.geofenceEnabled': 'false',
        } as any);

        const result = await getMyGeofenceInfo();

        expect(result.success).toBe(true);
        const keys = Object.keys(result.data!).sort();
        expect(keys).toEqual(['configInvalid', 'geofence', 'selfServiceEnabled']);
    });
});

describe('face verification on self-service attendance', () => {
    const FACE_ON = {
        'attendance.selfServiceEnabled': 'true',
        'attendance.geofenceEnabled': 'false',
        'attendance.faceVerifySelfServiceEnabled': 'true',
    };
    const FACE_OFF = {
        'attendance.selfServiceEnabled': 'true',
        'attendance.geofenceEnabled': 'false',
    };
    const LOCATION = { latitude: -6.12, longitude: 106.12, accuracy: 10 };
    const PHOTO = '/api/images/t/attendance/emp-1/in.jpg';
    const unit = (index = 0) =>
        Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) =>
            i === index ? 1 : 0,
        );
    const reading = (index = 0) => ({ embedding: unit(index), quality: 0.9 });
    const SERVICE_RECORD = {
        id: 'rec-from-service',
        employeeId: 'emp-1',
        clockInPhotoUrl: PHOTO,
        clockOutPhotoUrl: PHOTO,
        clockInFaceStatus: 'MISMATCH',
        clockOutFaceStatus: null,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
            code: 'EMP-001',
            name: 'Budi',
        } as any);
        vi.mocked(rateLimit).mockReturnValue({ success: true, count: 1, remaining: 9 });
        vi.mocked(AttendanceService.clockInSelfService).mockResolvedValue(
            SERVICE_RECORD as any,
        );
        vi.mocked(AttendanceService.clockOutSelfService).mockResolvedValue(
            SERVICE_RECORD as any,
        );
        dbMock.employeeFaceEmbedding.findMany.mockResolvedValue([]);
        dbMock.employeeFaceEmbedding.createMany.mockResolvedValue({ count: 1 });
        dbMock.attendanceRecord.update.mockResolvedValue({});
    });

    it('does not touch the database for faces when the flag is off', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_OFF as any);

        const result = await selfServiceClockIn('photo-url', LOCATION, reading());

        expect(result.success).toBe(true);
        expect(dbMock.attendanceRecord.update).not.toHaveBeenCalled();
        expect(dbMock.employeeFaceEmbedding.findMany).not.toHaveBeenCalled();
    });

    it('records the result on the record id returned by the service, not one from the client', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        dbMock.employeeFaceEmbedding.findMany.mockResolvedValue([
            { embedding: unit(0) },
        ]);

        await selfServiceClockIn('photo-url', LOCATION, {
            ...reading(0),
            recordId: 'rec-from-client',
        });

        expect(dbMock.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-from-service' },
            data: { clockInFaceStatus: 'MATCH', clockInFaceScore: 1 },
        });
        expect(dbMock.employeeFaceEmbedding.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ employeeId: 'emp-1' }),
            }),
        );
    });

    it('keeps the stored selfie URL as the source of a new reference, only on MATCH', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        dbMock.employeeFaceEmbedding.findMany.mockResolvedValue([
            { embedding: unit(1) },
        ]);
        await selfServiceClockIn('photo-url', LOCATION, reading(0));
        expect(dbMock.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();

        dbMock.employeeFaceEmbedding.findMany.mockResolvedValue([
            { embedding: unit(0) },
        ]);
        await selfServiceClockIn('photo-url', LOCATION, reading(0));
        expect(dbMock.employeeFaceEmbedding.createMany).toHaveBeenCalledWith(
            expect.objectContaining({
                data: [expect.objectContaining({ sourcePhotoUrl: PHOTO })],
            }),
        );
    });

    it('marks NOT_CHECKED when the flag is on but the client sent no face', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        await selfServiceClockIn('photo-url', LOCATION);

        expect(dbMock.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-from-service' },
            data: { clockInFaceStatus: 'NOT_CHECKED', clockInFaceScore: null },
        });
    });

    it('still succeeds when the face check itself fails, and logs no embedding', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        dbMock.attendanceRecord.update.mockRejectedValue(
            new Error('boom ' + unit(0).join(',')),
        );

        const result = await selfServiceClockIn('photo-url', LOCATION, reading());

        expect(result.success).toBe(true);
        expect(logger.error).toHaveBeenCalled();
        expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
            'boom',
        );
    });

    it('does not run the face check when clock-in itself fails', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        vi.mocked(AttendanceService.clockInSelfService).mockRejectedValue(
            new Error('Sudah absen shift ini hari ini'),
        );

        const result = await selfServiceClockIn('photo-url', LOCATION, reading());

        expect(result.success).toBe(false);
        expect(dbMock.attendanceRecord.update).not.toHaveBeenCalled();
    });

    it('never returns face results to the employee on clock-in or clock-out', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        const inResult = await selfServiceClockIn('photo-url', LOCATION, reading());
        const outResult = await selfServiceClockOut(LOCATION, PHOTO, reading());

        for (const result of [inResult, outResult]) {
            expect(result.success).toBe(true);
            expect(JSON.stringify(result.data)).not.toMatch(/Face/);
            expect(result.data).toMatchObject({ id: 'rec-from-service' });
        }
    });

    it('checks clock-out only when a clock-out photo was sent', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        vi.mocked(AttendanceService.clockOutSelfService).mockResolvedValue({
            ...SERVICE_RECORD,
            clockOutPhotoUrl: null,
        } as any);

        await selfServiceClockOut(LOCATION);
        expect(dbMock.attendanceRecord.update).not.toHaveBeenCalled();

        vi.mocked(AttendanceService.clockOutSelfService).mockResolvedValue(
            SERVICE_RECORD as any,
        );
        await selfServiceClockOut(LOCATION, PHOTO, { noFace: true });
        expect(dbMock.attendanceRecord.update).toHaveBeenCalledWith({
            where: { id: 'rec-from-service' },
            data: { clockOutFaceStatus: 'NO_FACE', clockOutFaceScore: null },
        });
    });

    it('hides face fields from the employee\'s own today status', async () => {
        vi.mocked(AttendanceService.getMyTodayStatus).mockResolvedValue({
            status: 'WORKING',
            record: SERVICE_RECORD as any,
            shiftName: 'Pagi',
        });

        const result = await getMyTodayAttendance();

        expect(result.success).toBe(true);
        expect(JSON.stringify(result.data)).not.toMatch(/Face/);
        expect(result.data?.record).toMatchObject({ id: 'rec-from-service' });
    });
});

describe('getSelfServiceFaceVerifyEnabled', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is false without an employee session', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null);

        await expect(getSelfServiceFaceVerifyEnabled()).resolves.toBe(false);
        expect(readAttendanceSettings).not.toHaveBeenCalled();
    });

    it('reflects the setting', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
        } as any);
        vi.mocked(readAttendanceSettings).mockResolvedValue({
            'attendance.faceVerifySelfServiceEnabled': 'true',
        } as any);
        await expect(getSelfServiceFaceVerifyEnabled()).resolves.toBe(true);

        vi.mocked(readAttendanceSettings).mockResolvedValue({} as any);
        await expect(getSelfServiceFaceVerifyEnabled()).resolves.toBe(false);
    });

    it('fails closed (false) when reading the setting throws', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'emp-1',
        } as any);
        vi.mocked(readAttendanceSettings).mockRejectedValue(new Error('db'));

        await expect(getSelfServiceFaceVerifyEnabled()).resolves.toBe(false);
    });
});
