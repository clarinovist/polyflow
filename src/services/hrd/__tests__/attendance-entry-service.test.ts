import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
    addAttendance,
    listAttendanceEntryOptions,
} from '../attendance-entry-service';
import { logActivity } from '@/lib/tools/audit';

// Hanya batas Prisma dan audit yang di-stub; semua data fiktif.
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const NOW = new Date('2026-12-24T10:00:00+07:00');
const INPUT = {
    employeeId: 'emp-1',
    workDate: '2026-12-20',
    workShiftId: 'shift-1',
    clockIn: '07:00',
    clockOut: '15:00',
    reason: 'Lupa absen',
};
const EMPLOYEE = {
    id: 'emp-1',
    name: 'Budi Contoh',
    code: 'E001',
    status: 'ACTIVE',
    joinDate: null as Date | null,
    payType: 'DAILY',
    dailyRate: new Prisma.Decimal(100000),
    overtimeHourlyRate: null,
    standardDayHours: new Prisma.Decimal(8),
};
const SHIFT = {
    id: 'shift-1',
    name: 'Pagi',
    startTime: '07:00',
    endTime: '15:00',
    plannedHours: null,
    status: 'ACTIVE',
};
const OTHER_RECORD = {
    workDate: new Date('2026-12-20T00:00:00.000Z'),
    workShiftId: 'shift-2',
    status: 'PRESENT',
    clockInAt: new Date('2026-12-20T16:00:00+07:00'),
    clockOutAt: new Date('2026-12-20T18:00:00+07:00'),
};

function createDb() {
    const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        employee: { findUnique: vi.fn().mockResolvedValue(EMPLOYEE) },
        workShift: { findUnique: vi.fn().mockResolvedValue(SHIFT) },
        attendanceRecord: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({ id: 'rec-1' }),
        },
        employeeSalaryHistory: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const db = {
        $transaction: vi.fn(async (run: (client: typeof tx) => unknown) =>
            run(tx),
        ),
    } as unknown as PrismaClient;
    return { db, tx };
}

let ctx: ReturnType<typeof createDb>;
const add = (override: Partial<typeof INPUT> = {}) =>
    addAttendance(ctx.db, { ...INPUT, ...override }, 'user-hrd', NOW);
const createdData = () =>
    ctx.tx.attendanceRecord.create.mock.calls[0][0].data;

function expectNothingWritten() {
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(logActivity).not.toHaveBeenCalled();
}

beforeEach(() => {
    vi.clearAllMocks();
    ctx = createDb();
});

describe('addAttendance — sukses', () => {
    it('membuat record hadir manual lengkap dengan jam dan upah', async () => {
        await expect(add()).resolves.toEqual({
            id: 'rec-1',
            workDate: '2026-12-20',
        });

        const data = createdData();
        expect(data).toMatchObject({
            employeeId: 'emp-1',
            workDate: new Date('2026-12-20T00:00:00.000Z'),
            workShiftId: 'shift-1',
            clockInAt: new Date('2026-12-20T07:00:00+07:00'),
            clockOutAt: new Date('2026-12-20T15:00:00+07:00'),
            status: 'PRESENT',
            source: 'MANUAL',
            createdById: 'user-hrd',
            notes: 'Lupa absen',
            isOvertimeShift: false,
        });
        expect(Number(data.plannedHours)).toBe(8);
        expect(Number(data.actualHours)).toBe(8);
        expect(Number(data.regularHours)).toBe(8);
        expect(Number(data.overtimeHours)).toBe(0);
        expect(Number(data.standardDayHours)).toBe(8);
        expect(Number(data.dailyRateSnapshot)).toBe(100000);
        expect(Number(data.overtimeRateSnapshot)).toBe(18750);
        expect(Number(data.dailyEarnings)).toBe(100000);
        expect(Number(data.overtimeEarnings)).toBe(0);
        expect(Number(data.totalEarnings)).toBe(100000);
    });

    it('mengunci baris karyawan sebelum memeriksa konflik', async () => {
        await add();

        expect(ctx.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            ctx.tx.attendanceRecord.findMany.mock.invocationCallOrder[0],
        );
        expect(String(ctx.tx.$queryRaw.mock.calls[0][0])).toContain(
            'FOR UPDATE',
        );
    });

    it('memeriksa record sehari sebelum sampai sehari sesudah', async () => {
        await add();

        expect(
            ctx.tx.attendanceRecord.findMany.mock.calls[0][0].where,
        ).toEqual({
            employeeId: 'emp-1',
            workDate: {
                gte: new Date('2026-12-19T00:00:00.000Z'),
                lte: new Date('2026-12-21T00:00:00.000Z'),
            },
        });
    });

    it('shift kedua di hari yang sama ditandai shift lembur', async () => {
        ctx.tx.attendanceRecord.findMany.mockResolvedValue([OTHER_RECORD]);

        await add();

        expect(createdData().isOvertimeShift).toBe(true);
    });

    it('memakai tarif yang berlaku pada tanggal kerja', async () => {
        ctx.tx.employeeSalaryHistory.findMany.mockResolvedValue([
            {
                changedAt: new Date('2026-12-22T08:00:00+07:00'),
                payType: 'DAILY',
                dailyRate: new Prisma.Decimal(100000),
                overtimeHourlyRate: null,
                standardDayHours: new Prisma.Decimal(8),
                changes: { dailyRate: { from: '80000', to: '100000' } },
            },
        ]);

        await add();

        expect(Number(createdData().dailyRateSnapshot)).toBe(80000);
        expect(Number(createdData().dailyEarnings)).toBe(80000);
    });

    it('audit ditulis di transaksi yang sama tanpa nominal upah', async () => {
        await add();

        expect(logActivity).toHaveBeenCalledTimes(1);
        const params = vi.mocked(logActivity).mock.calls[0][0];
        expect(params).toMatchObject({
            userId: 'user-hrd',
            action: 'ATTENDANCE_ADDED',
            entityType: 'AttendanceRecord',
            entityId: 'rec-1',
        });
        expect(params.tx).toBe(ctx.tx);
        expect(params.details).toContain('Lupa absen');
        expect(JSON.stringify({ ...params, tx: undefined })).not.toMatch(
            /100000|18750/,
        );
    });

    it('menerima karyawan yang bergabung pada tanggal kerja (WIB)', async () => {
        ctx.tx.employee.findUnique.mockResolvedValue({
            ...EMPLOYEE,
            joinDate: new Date('2026-12-19T17:00:00.000Z'),
        });

        await expect(add()).resolves.toMatchObject({ id: 'rec-1' });
    });
});

describe('addAttendance — penolakan', () => {
    const record = (override: object) =>
        ctx.tx.attendanceRecord.findMany.mockResolvedValue([
            { ...OTHER_RECORD, ...override },
        ]);
    const employee = (override: object) =>
        ctx.tx.employee.findUnique.mockResolvedValue({
            ...EMPLOYEE,
            ...override,
        });

    it.each([
        ['input tidak valid', () => {}, { reason: '' }, /Alasan/],
        ['tanggal masa depan', () => {}, { workDate: '2026-12-25' }, /belum tiba/],
        ['tanggal terlalu lama', () => {}, { workDate: '2026-11-22' }, /31 hari/],
        [
            'jam pulang belum lewat',
            () => {},
            { workDate: '2026-12-24' },
            /belum lewat/,
        ],
        [
            'karyawan tidak ada',
            () => ctx.tx.employee.findUnique.mockResolvedValue(null),
            {},
            /tidak ditemukan/,
        ],
        [
            'karyawan tidak aktif',
            () => employee({ status: 'INACTIVE' }),
            {},
            /tidak aktif/,
        ],
        [
            'sebelum bergabung',
            () => employee({ joinDate: new Date('2026-12-21T00:00:00.000Z') }),
            {},
            /belum bergabung/,
        ],
        [
            'shift tidak ada',
            () => ctx.tx.workShift.findUnique.mockResolvedValue(null),
            {},
            /tidak ditemukan/,
        ],
        [
            'shift tidak aktif',
            () =>
                ctx.tx.workShift.findUnique.mockResolvedValue({
                    ...SHIFT,
                    status: 'INACTIVE',
                }),
            {},
            /tidak aktif/,
        ],
        ['cuti', () => record({ status: 'ON_LEAVE' }), {}, /cuti/i],
        ['tidak hadir', () => record({ status: 'ABSENT' }), {}, /tidak hadir/],
        ['sesi terbuka', () => record({ clockOutAt: null }), {}, /Koreksi Jam/],
        ['shift sama', () => record({ workShiftId: 'shift-1' }), {}, /sudah ada/],
        [
            'tumpang tindih hari sebelumnya',
            () =>
                record({
                    workDate: new Date('2026-12-19T00:00:00.000Z'),
                    clockInAt: new Date('2026-12-19T22:00:00+07:00'),
                    clockOutAt: new Date('2026-12-20T08:00:00+07:00'),
                }),
            {},
            /bertabrakan/,
        ],
    ])('%s', async (_label, arrange, override, message) => {
        arrange();

        await expect(add(override)).rejects.toThrow(message);
        expectNothingWritten();
    });

    it('P2002 menjadi pesan "sudah ada" tanpa audit', async () => {
        ctx.tx.attendanceRecord.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('duplikat', {
                code: 'P2002',
                clientVersion: 'test',
            }),
        );

        await expect(add()).rejects.toThrow(/sudah ada/);
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('galat lain diteruskan apa adanya', async () => {
        ctx.tx.attendanceRecord.create.mockRejectedValue(new Error('db down'));

        await expect(add()).rejects.toThrow('db down');
    });
});

describe('listAttendanceEntryOptions', () => {
    const employeeFindMany = vi.fn();
    const assignmentFindMany = vi.fn();
    const db = {
        employee: { findMany: employeeFindMany },
        employeeShiftAssignment: { findMany: assignmentFindMany },
    } as unknown as PrismaClient;

    beforeEach(() => {
        employeeFindMany.mockResolvedValue([
            { id: 'emp-1', name: 'Budi Contoh', code: 'E001' },
            { id: 'emp-2', name: 'Siti Contoh', code: 'E002' },
        ]);
        assignmentFindMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
                workShift: { id: 'shift-1', name: 'Pagi' },
            },
        ]);
    });

    it('memuat karyawan aktif termasuk di hari Minggu dengan shift penugasan', async () => {
        const result = await listAttendanceEntryOptions(db, '2026-12-20');

        expect(result).toEqual([
            {
                employeeId: 'emp-1',
                name: 'Budi Contoh',
                code: 'E001',
                assignedShiftId: 'shift-1',
            },
            {
                employeeId: 'emp-2',
                name: 'Siti Contoh',
                code: 'E002',
                assignedShiftId: null,
            },
        ]);
    });

    it('menyaring hanya status dan tanggal bergabung, bukan record yang ada', async () => {
        await listAttendanceEntryOptions(db, '2026-12-20');

        expect(employeeFindMany.mock.calls[0][0].where).toEqual({
            status: 'ACTIVE',
            OR: [
                { joinDate: null },
                { joinDate: { lt: new Date('2026-12-21T00:00:00+07:00') } },
            ],
        });
    });

    it('menolak tanggal tidak valid tanpa query', async () => {
        employeeFindMany.mockClear();

        await expect(
            listAttendanceEntryOptions(db, '2026-02-30'),
        ).rejects.toThrow(/Tanggal/);
        expect(employeeFindMany).not.toHaveBeenCalled();
    });
});
