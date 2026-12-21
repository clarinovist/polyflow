import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AttendanceService } from '../attendance-service';
import { verifyPin } from '../pin-helpers';

/**
 * The kiosk has its own geofence mode (`attendance.kioskGeofenceMode`) because
 * the tablet often reports coarse network location while phones on /my are
 * accurate. Each clock path must read the mode of its own channel.
 */
vi.mock('../pin-helpers', () => ({
    verifyPin: vi.fn(),
}));

const mockDb = {
    appSetting: { findUnique: vi.fn() },
    employee: { findUnique: vi.fn() },
    workShift: { findUnique: vi.fn(), findMany: vi.fn() },
    employeeShiftAssignment: { findFirst: vi.fn() },
    attendanceRecord: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
    },
};

const db = mockDb as any;

const PHOTO = '/api/images/test/attendance/emp-1/clock_in-1.jpg';
const INSIDE = { latitude: -6.2001, longitude: 106.8001, accuracy: 10 };
// About 1.5 km from the office.
const FAR = { latitude: -6.21, longitude: 106.81, accuracy: 10 };
const COARSE = { ...FAR, accuracy: 2000 };
const GPS_REQUIRED =
    'Lokasi GPS wajib untuk absensi. Aktifkan izin lokasi di browser kiosk.';

const fence = {
    'attendance.latitude': '-6.2',
    'attendance.longitude': '106.8',
    'attendance.radiusMeters': '100',
    'attendance.maxAccuracyMeters': '50',
};
const withModes = (main: string, kiosk: string) => ({
    ...fence,
    'attendance.geofenceMode': main,
    'attendance.kioskGeofenceMode': kiosk,
});
const KIOSK_STRICT = withModes('observe', 'enforce');
const SELF_STRICT = withModes('enforce', 'observe');
const KIOSK_OFF = withModes('enforce', 'off');

const employee = {
    id: 'emp-1',
    name: 'Budi',
    code: 'EMP-001',
    pinHash: 'hashed',
    status: 'ACTIVE',
    payType: 'DAILY',
    dailyRate: 100000,
    overtimeHourlyRate: 0,
    standardDayHours: 8,
};
const shift = {
    id: 'shift-1',
    name: 'Pagi',
    startTime: '06:00',
    endTime: '14:00',
    plannedHours: null,
    status: 'ACTIVE',
};

function recordFrom(data: Record<string, unknown>) {
    return {
        id: 'rec-1',
        employeeId: 'emp-1',
        workDate: new Date(),
        workShiftId: 'shift-1',
        clockInAt: new Date(Date.now() - 3600_000),
        clockOutAt: null,
        isOvertimeShift: false,
        status: 'PRESENT',
        source: 'KIOSK',
        dailyRateSnapshot: 100000,
        overtimeRateSnapshot: 0,
        standardDayHours: 8,
        plannedHours: 8,
        actualHours: null,
        regularHours: 0,
        overtimeHours: 0,
        dailyEarnings: 0,
        overtimeEarnings: 0,
        totalEarnings: 0,
        employee: { name: 'Budi', code: 'EMP-001' },
        workShift: shift,
        ...data,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyPin).mockResolvedValue(true);
    mockDb.appSetting.findUnique.mockResolvedValue(null);
    mockDb.employee.findUnique.mockResolvedValue(employee);
    mockDb.workShift.findUnique.mockResolvedValue(shift);
    mockDb.employeeShiftAssignment.findFirst.mockResolvedValue({
        workShiftId: 'shift-1',
        workShift: shift,
    });
    mockDb.attendanceRecord.findFirst.mockResolvedValue(null);
    mockDb.attendanceRecord.findUnique.mockResolvedValue(null);
    mockDb.attendanceRecord.findMany.mockResolvedValue([recordFrom({})]);
    mockDb.attendanceRecord.count.mockResolvedValue(0);
    mockDb.attendanceRecord.create.mockImplementation(async (arg: any) =>
        recordFrom(arg.data),
    );
    mockDb.attendanceRecord.update.mockImplementation(async (arg: any) =>
        recordFrom(arg.data),
    );
});

const createdData = () => mockDb.attendanceRecord.create.mock.calls[0][0].data;
const updatedData = () => mockDb.attendanceRecord.update.mock.calls[0][0].data;

type Evidence = typeof FAR | undefined;
type Settings = Record<string, string>;

const kioskIn = (settings: Settings, locationEvidence: Evidence) =>
    AttendanceService.clockIn(
        db,
        {
            employeeCode: 'EMP-001',
            pin: '1234',
            clockInPhotoUrl: PHOTO,
            locationEvidence,
        },
        settings,
    );
const kioskOut = (settings: Settings, locationEvidence: Evidence) =>
    AttendanceService.clockOut(
        db,
        { employeeCode: 'EMP-001', pin: '1234', locationEvidence },
        settings,
    );
const selfIn = (settings: Settings, locationEvidence: Evidence) =>
    AttendanceService.clockInSelfService(
        db,
        {
            employeeId: 'emp-1',
            clockInPhotoUrl: PHOTO,
            locationEvidence: locationEvidence as typeof FAR,
        },
        settings,
    );
const selfOut = (settings: Settings, locationEvidence: Evidence) =>
    AttendanceService.clockOutSelfService(
        db,
        {
            employeeId: 'emp-1',
            locationEvidence: locationEvidence as typeof FAR,
        },
        settings,
    );

describe.each([
    ['clock-in', kioskIn, selfIn, createdData, 'clockInDistance'],
    ['clock-out', kioskOut, selfOut, updatedData, 'clockOutDistance'],
] as const)('%s geofence channel', (_label, kiosk, self, saved, column) => {
    describe('kiosk enforce, /my observe', () => {
        it('rejects a far kiosk', async () => {
            await expect(kiosk(KIOSK_STRICT, FAR)).rejects.toThrow(
                /dari kantor/,
            );
        });

        it('rejects a kiosk without location', async () => {
            await expect(kiosk(KIOSK_STRICT, undefined)).rejects.toThrow(
                GPS_REQUIRED,
            );
        });

        it('accepts a kiosk inside the fence and stores the distance', async () => {
            await kiosk(KIOSK_STRICT, INSIDE);

            expect(Number(saved()[column])).toBeLessThan(100);
        });

        it('does not reject a far /my and records the distance', async () => {
            await self(KIOSK_STRICT, FAR);

            expect(Number(saved()[column])).toBeGreaterThan(1000);
        });
    });

    describe('kiosk observe, /my enforce', () => {
        it('never rejects the kiosk on coarse network location', async () => {
            await kiosk(SELF_STRICT, COARSE);

            expect(Number(saved()[column])).toBeGreaterThan(1000);
        });

        it('never rejects the kiosk without location', async () => {
            await kiosk(SELF_STRICT, undefined);

            expect(saved()[column]).toBeNull();
        });

        it('still rejects a far /my', async () => {
            await expect(self(SELF_STRICT, FAR)).rejects.toThrow(/dari kantor/);
        });
    });

    describe('kiosk off, /my enforce', () => {
        it('neither rejects nor measures the kiosk', async () => {
            await kiosk(KIOSK_OFF, FAR);

            expect(saved()[column]).toBeNull();
        });

        it('still rejects a far /my', async () => {
            await expect(self(KIOSK_OFF, FAR)).rejects.toThrow(/dari kantor/);
        });
    });
});

describe('MANUAL clock-in', () => {
    it('is not gated or measured when the kiosk enforces', async () => {
        await AttendanceService.clockIn(
            db,
            { employeeCode: 'EMP-001', pin: '1234', source: 'MANUAL' },
            KIOSK_STRICT,
        );

        expect(createdData().clockInDistance).toBeNull();
    });
});
