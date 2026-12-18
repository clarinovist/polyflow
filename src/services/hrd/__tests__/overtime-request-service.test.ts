import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

import { Prisma, type PrismaClient } from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { hashPin } from '../pin-helpers';
import { KioskOvertimeService } from '../kiosk-overtime-service';
import { OvertimeRequestService } from '../overtime-request-service';
import { DEFAULT_WEEKLY_PAYROLL_POLICY } from '../weekly-payroll-policy';

// 2026-11-11 12:00 WIB
const NOW = new Date('2026-11-11T05:00:00.000Z');
const TODAY = '2026-11-11';

const dec = (n: number) => new Prisma.Decimal(n);

function makeDb() {
    const db = {
        employee: { findUnique: vi.fn() },
        overtimeRequest: {
            findFirst: vi.fn(),
            findUnique: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(),
            updateMany: vi.fn(),
            groupBy: vi.fn(),
        },
        attendanceRecord: { findMany: vi.fn() },
        appSetting: { findUnique: vi.fn().mockResolvedValue(null) },
        $transaction: vi.fn(),
    };
    db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
    return db;
}

type FakeDb = ReturnType<typeof makeDb>;
const asDb = (db: FakeDb) => db as unknown as PrismaClient;

const activeEmployee = {
    id: 'emp-1',
    code: 'EMP-001',
    name: 'Budi',
    status: 'ACTIVE',
};

function storedRequest(overrides: Record<string, unknown> = {}) {
    return {
        id: 'ot-1',
        employeeId: 'emp-1',
        workDate: new Date(`${TODAY}T00:00:00.000Z`),
        hours: dec(2),
        status: 'PENDING',
        employee: { code: 'EMP-001', name: 'Budi' },
        ...overrides,
    };
}

/** Fields the attendance query selects so the overtime rule can be applied. */
const attendanceShiftFields = {
    clockInAt: new Date(`${TODAY}T00:00:00.000Z`),
    isOvertimeShift: false,
    workShift: { startTime: '07:00' },
};

let db: FakeDb;

beforeEach(() => {
    vi.clearAllMocks();
    db = makeDb();
    db.employee.findUnique.mockResolvedValue(activeEmployee);
    db.overtimeRequest.findFirst.mockResolvedValue(null);
    db.overtimeRequest.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'ot-new', ...data, hours: dec(data.hours) }),
    );
    db.overtimeRequest.updateMany.mockResolvedValue({ count: 1 });
});

describe('OvertimeRequestService.create', () => {
    it('creates a pending kiosk request without an audit user', async () => {
        await OvertimeRequestService.create(asDb(db), {
            employeeId: 'emp-1',
            input: { workDate: TODAY, hours: 2, note: 'Kejar order' },
            source: 'KIOSK',
            now: NOW,
        });

        expect(db.overtimeRequest.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                employeeId: 'emp-1',
                hours: 2,
                reason: 'Kejar order',
                source: 'KIOSK',
                status: 'PENDING',
                createdById: null,
                reviewedById: null,
            }),
        });
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('records HRD overtime as approved and audits it inside the transaction', async () => {
        await OvertimeRequestService.create(asDb(db), {
            employeeId: 'emp-1',
            input: { workDate: TODAY, hours: 1.5 },
            source: 'HRD',
            actorUserId: 'user-hrd',
            now: NOW,
        });

        expect(db.overtimeRequest.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                status: 'APPROVED',
                createdById: 'user-hrd',
                reviewedById: 'user-hrd',
                reviewedAt: NOW,
            }),
        });
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                tx: db,
                userId: 'user-hrd',
                action: 'OVERTIME_RECORDED',
                entityId: 'ot-new',
                toStatus: 'APPROVED',
            }),
        );
    });

    it('requires the recording user for HRD entries', async () => {
        await expect(
            OvertimeRequestService.create(asDb(db), {
                employeeId: 'emp-1',
                input: { workDate: TODAY, hours: 1 },
                source: 'HRD',
                now: NOW,
            }),
        ).rejects.toThrow('Pencatat lembur wajib diisi');
    });

    it('rejects a second active request on the same date', async () => {
        db.overtimeRequest.findFirst.mockResolvedValue({ id: 'ot-old' });

        await expect(
            OvertimeRequestService.create(asDb(db), {
                employeeId: 'emp-1',
                input: { workDate: TODAY, hours: 1 },
                source: 'SELF_SERVICE',
                now: NOW,
            }),
        ).rejects.toThrow('Sudah ada pengajuan lembur');
        expect(db.overtimeRequest.create).not.toHaveBeenCalled();
    });

    it('turns a unique-index race into the same friendly message', async () => {
        db.overtimeRequest.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('dup', {
                code: 'P2002',
                clientVersion: 'test',
            }),
        );

        await expect(
            OvertimeRequestService.create(asDb(db), {
                employeeId: 'emp-1',
                input: { workDate: TODAY, hours: 1 },
                source: 'KIOSK',
                now: NOW,
            }),
        ).rejects.toThrow('Sudah ada pengajuan lembur');
    });

    it('rejects inactive and unknown employees', async () => {
        db.employee.findUnique.mockResolvedValueOnce({
            ...activeEmployee,
            status: 'INACTIVE',
        });
        const input = { workDate: TODAY, hours: 1 };
        await expect(
            OvertimeRequestService.create(asDb(db), {
                employeeId: 'emp-1',
                input,
                source: 'KIOSK',
                now: NOW,
            }),
        ).rejects.toThrow('Karyawan tidak aktif');

        db.employee.findUnique.mockResolvedValueOnce(null);
        await expect(
            OvertimeRequestService.create(asDb(db), {
                employeeId: 'emp-x',
                input,
                source: 'KIOSK',
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(NotFoundError);
    });
});

describe('OvertimeRequestService.review', () => {
    beforeEach(() => {
        db.overtimeRequest.findUnique.mockResolvedValue(storedRequest());
    });

    it('approves only a pending request and audits the transition', async () => {
        const result = await OvertimeRequestService.review(asDb(db), {
            id: 'ot-1',
            decision: 'APPROVE',
            notes: ' oke ',
            userId: 'user-hrd',
            now: NOW,
        });

        expect(result).toEqual({ id: 'ot-1', status: 'APPROVED' });
        expect(db.overtimeRequest.updateMany).toHaveBeenCalledWith({
            where: { id: 'ot-1', status: { in: ['PENDING'] } },
            data: {
                status: 'APPROVED',
                reviewedById: 'user-hrd',
                reviewedAt: NOW,
                reviewNotes: 'oke',
            },
        });
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                tx: db,
                action: 'OVERTIME_APPROVED',
                fromStatus: 'PENDING',
                toStatus: 'APPROVED',
            }),
        );
    });

    it('fails when another reviewer already processed the request', async () => {
        db.overtimeRequest.updateMany.mockResolvedValue({ count: 0 });

        await expect(
            OvertimeRequestService.review(asDb(db), {
                id: 'ot-1',
                decision: 'REJECT',
                userId: 'user-hrd',
                now: NOW,
            }),
        ).rejects.toThrow('sudah diproses');
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('refuses to approve overtime older than the HRD window', async () => {
        db.overtimeRequest.findUnique.mockResolvedValue(
            storedRequest({ workDate: new Date('2026-10-01T00:00:00.000Z') }),
        );

        await expect(
            OvertimeRequestService.review(asDb(db), {
                id: 'ot-1',
                decision: 'APPROVE',
                userId: 'user-hrd',
                now: NOW,
            }),
        ).rejects.toThrow('31 hari');
        expect(db.overtimeRequest.updateMany).not.toHaveBeenCalled();
    });

    it('reports a missing request', async () => {
        db.overtimeRequest.findUnique.mockResolvedValue(null);
        await expect(
            OvertimeRequestService.review(asDb(db), {
                id: 'missing',
                decision: 'APPROVE',
                userId: 'user-hrd',
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(NotFoundError);
    });
});

describe('OvertimeRequestService.cancel', () => {
    it('cancels an approved request from its current status', async () => {
        db.overtimeRequest.findUnique.mockResolvedValue(
            storedRequest({ status: 'APPROVED' }),
        );

        await OvertimeRequestService.cancel(asDb(db), {
            id: 'ot-1',
            userId: 'user-hrd',
            now: NOW,
        });

        expect(db.overtimeRequest.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'ot-1', status: { in: ['APPROVED'] } },
                data: expect.objectContaining({ status: 'CANCELLED' }),
            }),
        );
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'OVERTIME_CANCELLED',
                fromStatus: 'APPROVED',
                toStatus: 'CANCELLED',
            }),
        );
    });

    it('does not cancel a rejected request', async () => {
        db.overtimeRequest.findUnique.mockResolvedValue(
            storedRequest({ status: 'REJECTED' }),
        );
        await expect(
            OvertimeRequestService.cancel(asDb(db), {
                id: 'ot-1',
                userId: 'user-hrd',
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(BusinessRuleError);
    });
});

describe('OvertimeRequestService.list', () => {
    it('adds the attendance overtime of the same employee and date', async () => {
        db.overtimeRequest.findMany.mockResolvedValue([
            {
                ...storedRequest(),
                reason: null,
                source: 'KIOSK',
                reviewedBy: null,
                reviewNotes: null,
                createdAt: NOW,
            },
        ]);
        db.attendanceRecord.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                workDate: new Date(`${TODAY}T00:00:00.000Z`),
                overtimeHours: dec(1.25),
                ...attendanceShiftFields,
            },
            {
                employeeId: 'emp-1',
                workDate: new Date(`${TODAY}T00:00:00.000Z`),
                overtimeHours: null,
                ...attendanceShiftFields,
            },
        ]);

        const rows = await OvertimeRequestService.list(asDb(db), {
            status: 'PENDING',
        });

        expect(rows).toEqual([
            expect.objectContaining({
                id: 'ot-1',
                workDate: TODAY,
                hours: 2,
                attendanceOvertimeHours: 1.25,
                employeeCode: 'EMP-001',
            }),
        ]);
    });

    it('shows attendance overtime after the tenant tolerance rule', async () => {
        db.overtimeRequest.findMany.mockResolvedValue([
            {
                ...storedRequest(),
                reason: null,
                source: 'KIOSK',
                reviewedBy: null,
                reviewNotes: null,
                createdAt: NOW,
            },
        ]);
        db.appSetting.findUnique.mockResolvedValue({
            value: JSON.stringify({
                overtime: { source: 'MANUAL', toleranceMinutes: 10 },
            }),
        });
        db.attendanceRecord.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                workDate: new Date(`${TODAY}T00:00:00.000Z`),
                overtimeHours: dec(0.17),
                ...attendanceShiftFields,
            },
            {
                employeeId: 'emp-1',
                workDate: new Date(`${TODAY}T00:00:00.000Z`),
                overtimeHours: dec(0.75),
                ...attendanceShiftFields,
            },
        ]);

        const rows = await OvertimeRequestService.list(asDb(db), {
            status: 'PENDING',
        });

        expect(rows[0].attendanceOvertimeHours).toBe(0.75);
    });

    it('has no estimated paid hours for a pending request under the MANUAL rule', async () => {
        db.overtimeRequest.findMany.mockResolvedValue([
            {
                ...storedRequest(),
                employee: { code: 'EMP-001', name: 'Budi', payType: 'DAILY' },
                reason: null,
                source: 'KIOSK',
                reviewedBy: null,
                reviewNotes: null,
                createdAt: NOW,
            },
        ]);
        db.appSetting.findUnique.mockResolvedValue({
            value: JSON.stringify({ overtime: { source: 'MANUAL' } }),
        });
        db.attendanceRecord.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                workDate: new Date(`${TODAY}T00:00:00.000Z`),
                overtimeHours: dec(2),
                ...attendanceShiftFields,
            },
        ]);

        const rows = await OvertimeRequestService.list(asDb(db));

        expect(rows[0].estimatedPaidHours).toBeNull();
        expect(rows[0].attendanceOvertimeHours).toBe(2);
    });

    it('reuses the policy passed by the caller instead of reading it again', async () => {
        db.overtimeRequest.findMany.mockResolvedValue([
            {
                ...storedRequest(),
                reason: null,
                source: 'KIOSK',
                reviewedBy: null,
                reviewNotes: null,
                createdAt: NOW,
            },
        ]);
        db.attendanceRecord.findMany.mockResolvedValue([]);

        await OvertimeRequestService.list(asDb(db), {
            policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
        });

        expect(db.appSetting.findUnique).not.toHaveBeenCalled();
    });

    it('skips the attendance query when there are no requests', async () => {
        db.overtimeRequest.findMany.mockResolvedValue([]);
        expect(await OvertimeRequestService.list(asDb(db))).toEqual([]);
        expect(db.attendanceRecord.findMany).not.toHaveBeenCalled();
    });
});

describe('OvertimeRequestService.countByStatus', () => {
    it('counts requests per status and fills missing statuses with zero', async () => {
        db.overtimeRequest.groupBy.mockResolvedValue([
            { status: 'PENDING', _count: { _all: 3 } },
            { status: 'APPROVED', _count: { _all: 5 } },
        ]);

        const counts = await OvertimeRequestService.countByStatus(asDb(db), {
            from: '2026-09-10',
        });

        expect(counts).toEqual({
            PENDING: 3,
            APPROVED: 5,
            REJECTED: 0,
            CANCELLED: 0,
        });
        expect(db.overtimeRequest.groupBy).toHaveBeenCalledWith({
            by: ['status'],
            where: {
                workDate: {
                    gte: new Date('2026-09-10T00:00:00.000Z'),
                    lte: undefined,
                },
            },
            _count: { _all: true },
        });
    });

    it('returns all zeros when nothing falls in the window', async () => {
        db.overtimeRequest.groupBy.mockResolvedValue([]);

        const counts = await OvertimeRequestService.countByStatus(asDb(db));

        expect(counts).toEqual({
            PENDING: 0,
            APPROVED: 0,
            REJECTED: 0,
            CANCELLED: 0,
        });
    });
});

describe('KioskOvertimeService.create', () => {
    let pinHash: string;

    beforeAll(async () => {
        pinHash = await hashPin('123456');
    });

    beforeEach(() => {
        db.employee.findUnique.mockResolvedValue({ ...activeEmployee, pinHash });
    });

    it('checks the PIN before looking at the request input', async () => {
        await expect(
            KioskOvertimeService.create(
                asDb(db),
                {
                    employeeCode: 'EMP-001',
                    pin: '000000',
                    input: { workDate: 'bukan-tanggal', hours: 99 },
                },
                NOW,
            ),
        ).rejects.toThrow('PIN salah');
        expect(db.overtimeRequest.create).not.toHaveBeenCalled();
    });

    it('creates a pending kiosk request for the authenticated employee', async () => {
        const result = await KioskOvertimeService.create(
            asDb(db),
            {
                employeeCode: 'EMP-001',
                pin: '123456',
                input: { workDate: TODAY, hours: 2 },
            },
            NOW,
        );

        expect(result).toEqual({ id: 'ot-new', hours: 2 });
        expect(db.overtimeRequest.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                employeeId: 'emp-1',
                source: 'KIOSK',
                status: 'PENDING',
            }),
        });
    });
});
