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
const jobMocks = vi.hoisted(() => ({
    capture: vi.fn(),
    schedule: vi.fn(),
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
vi.mock('@/lib/storage/r2', () => ({ getTenantPrefix: vi.fn() }));
vi.mock('@/services/hrd/server-face-deps', () => ({
    defaultFaceServerDeps: {},
}));
vi.mock('@/services/hrd/server-face-jobs', () => ({
    captureFaceJobContext: jobMocks.capture,
    scheduleSelfServiceFaceCheck: jobMocks.schedule,
}));
vi.mock('next/headers', () => ({
    headers: vi.fn(() => Promise.resolve(new Map([['x-forwarded-for', '127.0.0.1']]))),
}));

import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { readAttendanceSettings } from '@/services/hrd/attendance-settings-reader';
import { AttendanceService } from '@/services/hrd/attendance-service';
import { rateLimit } from '@/lib/api/rate-limit';
import { logger } from '@/lib/config/logger';
import {
    selfServiceClockIn,
    selfServiceClockOut,
    getMyTodayAttendance,
    getMyGeofenceInfo,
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

describe('server-side face check on self-service attendance', () => {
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
    const CLIENT_FACE = { embedding: [1, 0, 0], quality: 0.9, recordId: 'rec-from-client' };
    const JOB_CONTEXT = { tenantKey: 't1', tenantPrefix: 'acme' };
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
        jobMocks.capture.mockResolvedValue(JOB_CONTEXT);
    });

    it('schedules nothing and captures no context when the flag is off', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_OFF as any);

        const result = await selfServiceClockIn('photo-url', LOCATION);

        expect(result.success).toBe(true);
        expect(jobMocks.capture).not.toHaveBeenCalled();
        expect(jobMocks.schedule).not.toHaveBeenCalled();
    });

    it('schedules the check with the record id and stored photo from the service, not the client', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        const result = await selfServiceClockIn('photo-url', LOCATION, CLIENT_FACE);

        expect(result.success).toBe(true);
        expect(jobMocks.schedule).toHaveBeenCalledTimes(1);
        expect(jobMocks.schedule).toHaveBeenCalledWith(JOB_CONTEXT, {
            record: { id: 'rec-from-service', employeeId: 'emp-1' },
            photoUrl: PHOTO,
        });
    });

    it('ignores the face sent by the client: no status or reference is written by the action', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        await selfServiceClockIn('photo-url', LOCATION, CLIENT_FACE);
        await selfServiceClockIn('photo-url', LOCATION, { noFace: true });

        expect(dbMock.attendanceRecord.update).not.toHaveBeenCalled();
        expect(dbMock.employeeFaceEmbedding.createMany).not.toHaveBeenCalled();
        expect(jobMocks.schedule.mock.calls[0]).toEqual(jobMocks.schedule.mock.calls[1]);
    });

    it('does not schedule when the stored record has no clock-in photo', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        vi.mocked(AttendanceService.clockInSelfService).mockResolvedValue({
            ...SERVICE_RECORD,
            clockInPhotoUrl: null,
        } as any);

        const result = await selfServiceClockIn('photo-url', LOCATION);

        expect(result.success).toBe(true);
        expect(jobMocks.schedule).not.toHaveBeenCalled();
    });

    it('returns success without waiting for the job, which keeps running detached', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        let jobFinished = false;
        jobMocks.schedule.mockImplementation(() => {
            void new Promise<void>((resolve) => setTimeout(resolve, 50)).then(() => {
                jobFinished = true;
            });
        });

        const result = await selfServiceClockIn('photo-url', LOCATION);

        expect(result.success).toBe(true);
        expect(jobFinished).toBe(false);
    });

    it('still succeeds when scheduling fails, and logs only the error name', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        jobMocks.capture.mockRejectedValue(new Error('boom 0.1,0.2'));

        const result = await selfServiceClockIn('photo-url', LOCATION);

        expect(result.success).toBe(true);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
            'boom',
        );
    });

    it('does not schedule when clock-in itself fails', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);
        vi.mocked(AttendanceService.clockInSelfService).mockRejectedValue(
            new Error('Sudah absen shift ini hari ini'),
        );

        const result = await selfServiceClockIn('photo-url', LOCATION);

        expect(result.success).toBe(false);
        expect(jobMocks.schedule).not.toHaveBeenCalled();
    });

    it('never checks faces on clock-out, even with a photo and a client face', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        const result = await selfServiceClockOut(LOCATION, PHOTO, CLIENT_FACE);

        expect(result.success).toBe(true);
        expect(jobMocks.schedule).not.toHaveBeenCalled();
        expect(dbMock.attendanceRecord.update).not.toHaveBeenCalled();
    });

    it('never returns face results to the employee on clock-in or clock-out', async () => {
        vi.mocked(readAttendanceSettings).mockResolvedValue(FACE_ON as any);

        const inResult = await selfServiceClockIn('photo-url', LOCATION);
        const outResult = await selfServiceClockOut(LOCATION, PHOTO);

        for (const result of [inResult, outResult]) {
            expect(result.success).toBe(true);
            expect(JSON.stringify(result.data)).not.toMatch(/Face/);
            expect(result.data).toMatchObject({ id: 'rec-from-service' });
        }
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
