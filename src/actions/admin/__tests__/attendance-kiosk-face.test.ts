import { describe, it, expect, vi, beforeEach } from 'vitest';
import { kioskClockIn, kioskClockOut } from '../attendance';
import { AttendanceService } from '@/services/hrd/attendance-service';
import { logger } from '@/lib/config/logger';
import { FACE_EMBEDDING_DIM } from '@/lib/face/constants';

const mocks = vi.hoisted(() => ({
    settingFindMany: vi.fn(),
    recordKioskFace: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({
    prisma: { appSetting: { findMany: mocks.settingFindMany } },
    getTenantIdFromContext: () => 'tenant-1',
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/hrd/kiosk-guard', () => ({
    checkKioskRateLimit: vi.fn(async () => true),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/services/hrd/attendance-service', () => ({
    AttendanceService: { clockIn: vi.fn(), clockOut: vi.fn() },
}));
vi.mock('@/services/hrd/kiosk-face-service', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/hrd/kiosk-face-service')
    >()),
    recordKioskFace: mocks.recordKioskFace,
}));

const PHOTO = ' https://cdn.example/selfie.jpg ';
const CLOCK_IN_RESULT = {
    id: 'att-1',
    employeeId: 'emp-real',
    employeeName: 'Budi',
    clockInPhotoUrl: 'https://cdn.example/selfie.jpg',
};
const FACE = {
    embedding: Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) =>
        i === 0 ? 1 : 0,
    ),
    quality: 0.98,
    suggestedEmployeeId: 'emp-guess',
    suggestedScore: 0.61,
};

const armFlag = (value: string | null) =>
    mocks.settingFindMany.mockResolvedValue(
        value === null
            ? []
            : [{ key: 'attendance.faceSuggestEnabled', value }],
    );

describe('kioskClockIn with face evidence', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(AttendanceService.clockIn).mockResolvedValue(
            CLOCK_IN_RESULT as never,
        );
        mocks.recordKioskFace.mockResolvedValue(undefined);
        armFlag('true');
    });

    it('saves the face for the employee returned by clockIn, not from the client', async () => {
        const res = await kioskClockIn(
            'EMP-001',
            '1234',
            undefined,
            PHOTO,
            undefined,
            FACE,
        );

        expect(res.success).toBe(true);
        expect(mocks.recordKioskFace).toHaveBeenCalledTimes(1);
        const [, params] = mocks.recordKioskFace.mock.calls[0];
        expect(params).toEqual({
            tenantKey: 'tenant-1',
            employeeId: 'emp-real',
            sourcePhotoUrl: 'https://cdn.example/selfie.jpg',
            face: FACE,
        });
    });

    it('saves only after clockIn succeeded', async () => {
        const order: string[] = [];
        vi.mocked(AttendanceService.clockIn).mockImplementation(async () => {
            order.push('clockIn');
            return CLOCK_IN_RESULT as never;
        });
        mocks.recordKioskFace.mockImplementation(async () => {
            order.push('saveFace');
        });

        await kioskClockIn('EMP-001', '1234', undefined, PHOTO, undefined, FACE);

        expect(order).toEqual(['clockIn', 'saveFace']);
    });

    it('does not save when clockIn fails (wrong PIN)', async () => {
        vi.mocked(AttendanceService.clockIn).mockRejectedValue(
            new Error('PIN salah'),
        );

        const res = await kioskClockIn(
            'EMP-001',
            '0000',
            undefined,
            PHOTO,
            undefined,
            FACE,
        );

        expect(res).toEqual({
            success: false,
            error: 'PIN yang Anda masukkan salah',
        });
        expect(mocks.recordKioskFace).not.toHaveBeenCalled();
    });

    it('still reports a successful clock-in when saving the face fails', async () => {
        mocks.recordKioskFace.mockRejectedValue(new Error('db down'));

        const res = await kioskClockIn(
            'EMP-001',
            '1234',
            undefined,
            PHOTO,
            undefined,
            FACE,
        );

        expect(res).toEqual({ success: true, data: CLOCK_IN_RESULT });
        expect(logger.error).toHaveBeenCalledWith(
            'Save kiosk face failed',
            expect.objectContaining({ module: 'AttendanceActions' }),
        );
    });

    it('ignores faceInput while the feature flag is off', async () => {
        armFlag(null);

        const res = await kioskClockIn(
            'EMP-001',
            '1234',
            undefined,
            PHOTO,
            undefined,
            FACE,
        );

        expect(res.success).toBe(true);
        expect(mocks.recordKioskFace).not.toHaveBeenCalled();
    });

    it('never returns the /my face check fields to the kiosk on clock-in', async () => {
        vi.mocked(AttendanceService.clockIn).mockResolvedValue({
            ...CLOCK_IN_RESULT,
            clockInFaceStatus: 'MISMATCH',
            clockOutFaceStatus: null,
        } as never);

        const res = await kioskClockIn('EMP-001', '1234', undefined, PHOTO);

        expect(res.success).toBe(true);
        expect(JSON.stringify(res.data)).not.toMatch(/Face/);
        expect(res.data).toMatchObject({ id: 'att-1' });
    });

    it('never returns the /my face check fields to the kiosk on clock-out', async () => {
        vi.mocked(AttendanceService.clockOut).mockResolvedValue({
            ...CLOCK_IN_RESULT,
            clockInFaceStatus: 'MISMATCH',
            clockOutFaceStatus: 'NO_FACE',
        } as never);

        const res = await kioskClockOut('EMP-001', '1234');

        expect(res.success).toBe(true);
        expect(JSON.stringify(res.data)).not.toMatch(/Face/);
        expect(res.data).toMatchObject({ id: 'att-1' });
    });

    it('behaves exactly as before when no faceInput is sent', async () => {
        const res = await kioskClockIn('EMP-001', '1234', undefined, PHOTO);

        expect(res).toEqual({ success: true, data: CLOCK_IN_RESULT });
        expect(mocks.recordKioskFace).not.toHaveBeenCalled();
        expect(AttendanceService.clockIn).toHaveBeenCalledTimes(1);
        expect(AttendanceService.clockIn).toHaveBeenCalledWith(
            expect.anything(),
            {
                employeeCode: 'EMP-001',
                pin: '1234',
                workShiftId: undefined,
                clockInPhotoUrl: 'https://cdn.example/selfie.jpg',
                locationEvidence: undefined,
            },
            expect.any(Object),
        );
    });

    describe('capture diagnostics', () => {
        const run = (diagnostics: unknown, face: unknown = undefined) =>
            (kioskClockIn as unknown as (...args: unknown[]) => Promise<unknown>)(
                'EMP-001',
                '1234',
                undefined,
                PHOTO,
                undefined,
                face,
                diagnostics,
            );
        const captureLogs = () =>
            vi
                .mocked(logger.info)
                .mock.calls.filter(([message]) => message === 'Kiosk face capture');

        it('logs outcome and duration once after a successful clock-in, without personal data', async () => {
            const res = await run({ outcome: 'timeout', durationMs: 1234 });

            expect(res).toEqual({ success: true, data: CLOCK_IN_RESULT });
            expect(captureLogs()).toEqual([
                [
                    'Kiosk face capture',
                    {
                        outcome: 'timeout',
                        durationMs: 1234,
                        module: 'AttendanceActions',
                    },
                ],
            ]);
        });

        it('logs after the clock-in itself, and also when a face was saved', async () => {
            const order: string[] = [];
            vi.mocked(AttendanceService.clockIn).mockImplementation(async () => {
                order.push('clockIn');
                return CLOCK_IN_RESULT as never;
            });
            vi.mocked(logger.info).mockImplementation(() => {
                order.push('log');
            });

            await run({ outcome: 'captured', durationMs: 900 }, FACE);

            expect(order).toEqual(['clockIn', 'log']);
            expect(mocks.recordKioskFace).toHaveBeenCalledTimes(1);
        });

        it('does not log when the clock-in fails', async () => {
            vi.mocked(AttendanceService.clockIn).mockRejectedValue(
                new Error('PIN salah'),
            );

            const res = await run({ outcome: 'captured', durationMs: 10 });

            expect(res).toMatchObject({ success: false });
            expect(captureLogs()).toHaveLength(0);
        });

        it('does not log while the feature flag is off', async () => {
            armFlag(null);

            const res = await run({ outcome: 'captured', durationMs: 10 });

            expect(res).toEqual({ success: true, data: CLOCK_IN_RESULT });
            expect(captureLogs()).toHaveLength(0);
        });

        it('does not log when no diagnostics are sent', async () => {
            await run(undefined);
            expect(captureLogs()).toHaveLength(0);
        });

        it.each([
            ['unknown outcome', { outcome: 'hacked', durationMs: 5 }],
            ['non-object', 'captured'],
            ['null', null],
        ])('ignores invalid diagnostics (%s) without failing the clock-in', async (_label, bad) => {
            const res = await run(bad);

            expect(res).toEqual({ success: true, data: CLOCK_IN_RESULT });
            expect(captureLogs()).toHaveLength(0);
            expect(logger.error).not.toHaveBeenCalled();
        });

        it('drops only an out-of-range duration', async () => {
            await run({ outcome: 'no_face', durationMs: 999_999 });

            expect(captureLogs()).toEqual([
                [
                    'Kiosk face capture',
                    {
                        outcome: 'no_face',
                        durationMs: undefined,
                        module: 'AttendanceActions',
                    },
                ],
            ]);
        });
    });
});
