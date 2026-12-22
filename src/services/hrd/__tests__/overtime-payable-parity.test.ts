import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { OvertimeRequestService } from '../overtime-request-service';
import { PayrollService } from '../payroll-service';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    WEEKLY_PAYROLL_POLICY_KEY,
    type ManualOvertimeBasis,
    type OvertimeSource,
} from '../weekly-payroll-policy';

/**
 * Paritas: kolom "Perkiraan dibayar" di halaman Lembur harus sama dengan jam
 * lembur yang dihasilkan gaji mingguan untuk data yang sama. Kedua jalur
 * dijalankan sungguhan terhadap satu database palsu yang sama.
 */

const dec = (n: number) => ({ toNumber: () => n, valueOf: () => n });
const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Senin 20 Jul 2026 10.00 WIB: minggu 13–19 Jul sudah lewat seluruhnya. */
const AFTER_THE_WEEK = new Date('2026-07-20T03:00:00.000Z');
const DAY = '2026-07-15';
const IN_WEEK = utc(DAY);

interface Scenario {
    payType?: string;
    source: OvertimeSource;
    manualBasis?: ManualOvertimeBasis;
    toleranceMinutes?: number;
    earlyArrivalCountsAsOvertime?: boolean;
    attendance: Record<string, unknown>[];
    request: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; hours: number };
}

function attendance(overrides: Record<string, unknown> = {}) {
    return {
        employeeId: 'emp-1',
        workDate: IN_WEEK,
        status: 'PRESENT',
        clockInAt: new Date(`${DAY}T07:00:00+07:00`),
        clockOutAt: new Date(`${DAY}T17:00:00+07:00`),
        isOvertimeShift: false,
        plannedHours: dec(8),
        actualHours: dec(10),
        regularHours: dec(8),
        overtimeHours: dec(2),
        standardDayHours: dec(8),
        dailyRateSnapshot: dec(88000),
        overtimeRateSnapshot: dec(16500),
        dailyEarnings: dec(88000),
        overtimeEarnings: dec(33000),
        totalEarnings: dec(121000),
        workShift: { name: 'Shift I', startTime: '07:00' },
        ...overrides,
    };
}

const mockDb = {
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    productionExecution: { findMany: vi.fn() },
    appSetting: { findMany: vi.fn(), findUnique: vi.fn() },
    leaveRequest: { findMany: vi.fn() },
    employeeLoan: { findMany: vi.fn() },
    employeeAttendanceBonus: { findMany: vi.fn() },
    overtimeRequest: { findMany: vi.fn() },
    // Tanpa libur perusahaan.
    companyHolidayEmployee: { findMany: vi.fn(async () => []) },
};
const db = mockDb as unknown as PrismaClient;

function arrange(scenario: Scenario) {
    const payType = scenario.payType ?? 'DAILY';
    const stored = JSON.stringify({
        ...DEFAULT_WEEKLY_PAYROLL_POLICY,
        overtime: {
            source: scenario.source,
            manualBasis: scenario.manualBasis ?? 'ATTENDANCE_CAPPED',
            toleranceMinutes: scenario.toleranceMinutes ?? 0,
            earlyArrivalCountsAsOvertime:
                scenario.earlyArrivalCountsAsOvertime ?? true,
        },
    });
    const request = {
        id: 'ot-1',
        employeeId: 'emp-1',
        workDate: IN_WEEK,
        hours: dec(scenario.request.hours),
        status: scenario.request.status,
        reason: null,
        source: 'HRD',
        reviewNotes: null,
        createdAt: AFTER_THE_WEEK,
        employee: { code: 'EMP-001', name: 'Budi', payType },
        reviewedBy: null,
    };
    mockDb.appSetting.findMany.mockResolvedValue([
        { key: WEEKLY_PAYROLL_POLICY_KEY, value: stored },
    ]);
    mockDb.appSetting.findUnique.mockResolvedValue({ value: stored });
    mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        name: 'Budi',
        code: 'EMP-001',
        payType,
        bpjsParticipant: false,
        bpjsEmployeeDeduction: null,
        joinDate: utc('2025-01-06'),
    });
    mockDb.attendanceRecord.findMany.mockResolvedValue(scenario.attendance);
    // Satu stub untuk dua pemanggil: daftar HRD (tanpa select) dan jam disetujui (select).
    mockDb.overtimeRequest.findMany.mockImplementation(
        async (args: { select?: unknown }) =>
            args.select
                ? request.status === 'APPROVED'
                    ? [
                          {
                              employeeId: request.employeeId,
                              workDate: request.workDate,
                              hours: request.hours,
                          },
                      ]
                    : []
                : [request],
    );
}

/** Jam lembur yang dibayar gaji mingguan pada tanggal itu. */
async function payrollHours(): Promise<number> {
    const week = await PayrollService.getWeeklyPayrollByDate(
        db,
        'emp-1',
        IN_WEEK,
    );
    const records = week.records.filter(
        (r) => r.date.toISOString().slice(0, 10) === DAY,
    );
    // Aturan NONE: payroll tetap mengisi jam mentah tetapi upah 0, jadi tidak dibayar.
    const isPaid = records.some((r) => r.overtimeEarnings > 0);
    return isPaid
        ? records.reduce((sum, r) => sum + r.overtimeHours, 0)
        : 0;
}

async function estimate(): Promise<number | null> {
    const [row] = await OvertimeRequestService.list(db);
    return row.estimatedPaidHours;
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(AFTER_THE_WEEK);
    mockDb.employee.findMany.mockResolvedValue([{ id: 'emp-1' }]);
    mockDb.productionExecution.findMany.mockResolvedValue([]);
    mockDb.leaveRequest.findMany.mockResolvedValue([]);
    mockDb.employeeLoan.findMany.mockResolvedValue([]);
    mockDb.employeeAttendanceBonus.findMany.mockResolvedValue([]);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('perkiraan jam dibayar = jam gaji mingguan', () => {
    it('MANUAL dasar absensi: dibatasi jam lembur absensi', async () => {
        arrange({
            source: 'MANUAL',
            manualBasis: 'ATTENDANCE_CAPPED',
            attendance: [attendance({ overtimeHours: dec(1.5) })],
            request: { status: 'APPROVED', hours: 3 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(1.5);
        expect(await estimate()).toBe(paid);
    });

    it('MANUAL dasar jam disetujui: dibayar penuh walau absensi lebih sedikit', async () => {
        arrange({
            source: 'MANUAL',
            manualBasis: 'APPROVED_HOURS',
            attendance: [attendance({ overtimeHours: dec(1) })],
            request: { status: 'APPROVED', hours: 3 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(3);
        expect(await estimate()).toBe(paid);
    });

    it('MANUAL dasar jam disetujui: record tanpa tarif lembur tidak menerima jam', async () => {
        arrange({
            source: 'MANUAL',
            manualBasis: 'APPROVED_HOURS',
            attendance: [
                attendance({
                    dailyRateSnapshot: dec(0),
                    overtimeRateSnapshot: dec(0),
                    overtimeEarnings: dec(0),
                    dailyEarnings: dec(0),
                    totalEarnings: dec(0),
                }),
            ],
            request: { status: 'APPROVED', hours: 3 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(0);
        expect(await estimate()).toBe(paid);
    });

    it('MANUAL dasar absensi: dua record sehari memakai sisa jam disetujui berurutan', async () => {
        arrange({
            source: 'MANUAL',
            manualBasis: 'ATTENDANCE_CAPPED',
            attendance: [
                attendance({ overtimeHours: dec(1) }),
                attendance({
                    isOvertimeShift: true,
                    clockInAt: new Date(`${DAY}T18:00:00+07:00`),
                    overtimeHours: dec(2),
                    overtimeEarnings: dec(33000),
                }),
            ],
            request: { status: 'APPROVED', hours: 2 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(2);
        expect(await estimate()).toBe(paid);
    });

    it('AUTO dengan toleransi dan datang awal tidak dihitung: jam absensi setelah aturan', async () => {
        arrange({
            source: 'AUTO',
            toleranceMinutes: 10,
            earlyArrivalCountsAsOvertime: false,
            attendance: [
                attendance({
                    clockInAt: new Date(`${DAY}T06:30:00+07:00`),
                    overtimeHours: dec(1),
                    overtimeEarnings: dec(16500),
                }),
            ],
            request: { status: 'PENDING', hours: 1 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(0.5);
        expect(await estimate()).toBe(paid);
    });

    it('NONE: tidak ada jam dibayar', async () => {
        arrange({
            source: 'NONE',
            attendance: [attendance()],
            request: { status: 'APPROVED', hours: 2 },
        });

        const paid = await payrollHours();

        expect(paid).toBe(0);
        expect(await estimate()).toBe(paid);
    });

    it('karyawan bukan harian memakai aturan bawaan walau tenant MANUAL', async () => {
        arrange({
            payType: 'PIECE',
            source: 'MANUAL',
            attendance: [attendance({ overtimeHours: dec(2) })],
            request: { status: 'PENDING', hours: 2 },
        });

        const week = await PayrollService.getWeeklyPayrollByDate(
            db,
            'emp-1',
            IN_WEEK,
        );
        const payrollOvertime = week.records
            .filter((r) => r.date.toISOString().slice(0, 10) === DAY)
            .reduce((sum, r) => sum + r.overtimeHours, 0);

        expect(payrollOvertime).toBe(2);
        expect(await estimate()).toBe(payrollOvertime);
    });

    it('MANUAL: pengajuan yang belum disetujui tidak punya perkiraan', async () => {
        arrange({
            source: 'MANUAL',
            attendance: [attendance()],
            request: { status: 'PENDING', hours: 2 },
        });

        expect(await payrollHours()).toBe(0);
        expect(await estimate()).toBeNull();
    });

    it('MANUAL: pengajuan ditolak tidak punya perkiraan', async () => {
        arrange({
            source: 'MANUAL',
            attendance: [attendance()],
            request: { status: 'REJECTED', hours: 2 },
        });

        expect(await payrollHours()).toBe(0);
        expect(await estimate()).toBeNull();
    });
});
