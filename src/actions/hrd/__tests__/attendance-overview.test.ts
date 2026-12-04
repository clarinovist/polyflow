import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    requireAccess: vi.fn(),
    attendanceFindMany: vi.fn(),
    employeeFindMany: vi.fn(),
    appSettingFindMany: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        attendanceRecord: { findMany: mocks.attendanceFindMany },
        employee: { findMany: mocks.employeeFindMany },
        appSetting: { findMany: mocks.appSettingFindMany },
    },
}));
vi.mock('@/lib/auth/hrd-access', () => ({
    requireAttendanceOverviewAccess: mocks.requireAccess,
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { getHrdAttendanceOverview } from '../attendance-overview';

function record(employeeId: string, date: string) {
    return {
        employeeId,
        workDate: new Date(`${date}T00:00:00.000Z`),
        status: 'PRESENT' as const,
        clockInAt: new Date(`${date}T06:50:00+07:00`),
        workShift: { startTime: '07:00' },
    };
}

describe('getHrdAttendanceOverview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Saturday 2026-11-14 10:00 WIB → range of 7 days ends Friday 2026-11-13.
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-14T03:00:00.000Z'));
        mocks.requireAccess.mockResolvedValue({ user: { role: 'HRD' } });
        mocks.employeeFindMany.mockResolvedValue([
            { id: 'e1', name: 'Ani', code: 'K-01', joinDate: null },
            { id: 'e2', name: 'Budi', code: 'K-02', joinDate: null },
        ]);
        mocks.attendanceFindMany.mockResolvedValue([]);
        mocks.appSettingFindMany.mockResolvedValue([]);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('rejects roles without attendance overview access before querying', async () => {
        mocks.requireAccess.mockRejectedValue(new Error('Forbidden'));

        const res = await getHrdAttendanceOverview({ days: 30 });

        expect(res.success).toBe(false);
        expect(mocks.employeeFindMany).not.toHaveBeenCalled();
        expect(mocks.attendanceFindMany).not.toHaveBeenCalled();
    });

    it('rejects a range that is not one of the presets', async () => {
        const res = await getHrdAttendanceOverview({ days: 365 });

        expect(res.success).toBe(false);
        expect(mocks.attendanceFindMany).not.toHaveBeenCalled();
    });

    it('queries a range ending yesterday and selects only safe employee fields', async () => {
        await getHrdAttendanceOverview({ days: 7 });

        expect(mocks.attendanceFindMany.mock.calls[0][0].where.workDate).toEqual({
            gte: new Date('2026-11-07T00:00:00.000Z'),
            lte: new Date('2026-11-13T00:00:00.000Z'),
        });
        expect(mocks.employeeFindMany).toHaveBeenCalledWith({
            where: { status: 'ACTIVE' },
            select: { id: true, name: true, code: true, joinDate: true },
        });
    });

    it('builds trend and per-employee rates from active employees only', async () => {
        mocks.attendanceFindMany.mockResolvedValue([
            record('e1', '2026-11-09'),
            record('e1', '2026-11-10'),
            record('inactive', '2026-11-09'),
        ]);

        const res = await getHrdAttendanceOverview({ days: 7 });

        expect(res.success).toBe(true);
        if (!res.success || !res.data) throw new Error('expected data');
        expect(res.data.from).toBe('2026-11-07');
        expect(res.data.to).toBe('2026-11-13');
        const monday = res.data.days.find((d) => d.date === '2026-11-09');
        expect(monday).toEqual({
            date: '2026-11-09',
            present: 1,
            eligibleHeadcount: 2,
            attendanceRate: 50,
        });
        expect(res.data.days.every((d) => d.present <= (d.eligibleHeadcount ?? 0))).toBe(true);
        expect(res.data.employees.map((e) => [e.employeeId, e.present, e.workingDays])).toEqual([
            ['e2', 0, 6],
            ['e1', 2, 6],
        ]);
    });
});