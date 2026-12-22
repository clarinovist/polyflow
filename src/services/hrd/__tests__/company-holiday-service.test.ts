import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

import { Prisma, type PrismaClient } from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { CompanyHolidayService } from '../company-holiday-service';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const dec = (n: number) => new Prisma.Decimal(n);

/** `tx` sengaja objek terpisah dari `db` supaya tulisan di luar transaksi ketahuan. */
function makeTx() {
    return {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'hol-1' }]),
        employee: { findMany: vi.fn().mockResolvedValue([]) },
        companyHoliday: {
            findUnique: vi.fn(),
            create: vi.fn().mockResolvedValue({ id: 'hol-new' }),
            update: vi.fn(),
            delete: vi.fn(),
        },
        companyHolidayEmployee: {
            findMany: vi.fn().mockResolvedValue([]),
            createMany: vi.fn(),
            updateMany: vi.fn(),
            deleteMany: vi.fn(),
        },
    };
}

let tx: ReturnType<typeof makeTx>;
let db: {
    $transaction: ReturnType<typeof vi.fn>;
    companyHoliday: { findMany: ReturnType<typeof vi.fn> };
};
const asDb = () => db as unknown as PrismaClient;

function employee(id: string, override: Record<string, unknown> = {}) {
    return {
        id,
        name: `Nama ${id}`,
        status: 'ACTIVE',
        payType: 'DAILY',
        dailyRate: dec(90000),
        ...override,
    };
}

function storedHoliday(employeeIds: string[]) {
    return {
        id: 'hol-1',
        date: day('2026-11-20'),
        name: 'Cuti Bersama',
        isPaid: false,
        employees: employeeIds.map((employeeId) => ({
            employeeId,
            dailyRateSnapshot: dec(70000),
        })),
    };
}

const input = {
    date: '2026-11-20',
    name: 'Cuti Bersama',
    isPaid: true,
    employeeIds: ['emp-1'],
};

const create = (override = {}) =>
    CompanyHolidayService.create(asDb(), {
        input: { ...input, ...override },
        userId: 'user-1',
    });

const update = (override = {}) =>
    CompanyHolidayService.update(asDb(), {
        id: 'hol-1',
        input: { ...input, ...override },
        userId: 'user-1',
    });

const remove = () =>
    CompanyHolidayService.remove(asDb(), { id: 'hol-1', userId: 'user-1' });

const auditCall = () => vi.mocked(logActivity).mock.calls[0][0];

beforeEach(() => {
    vi.clearAllMocks();
    tx = makeTx();
    db = {
        $transaction: vi.fn((fn: (client: unknown) => unknown) => fn(tx)),
        companyHoliday: { findMany: vi.fn() },
    };
});

describe('CompanyHolidayService.create', () => {
    it('stores a rate snapshot only for daily paid employees', async () => {
        tx.employee.findMany.mockResolvedValue([
            employee('emp-1'),
            employee('emp-2', { payType: 'PIECE' }),
            employee('emp-3', { payType: 'MONTHLY' }),
        ]);

        const result = await create({
            employeeIds: ['emp-1', 'emp-2', 'emp-3'],
        });

        expect(result).toEqual({ id: 'hol-new' });
        expect(tx.companyHoliday.create).toHaveBeenCalledWith({
            data: {
                date: day('2026-11-20'),
                name: 'Cuti Bersama',
                isPaid: true,
                createdById: 'user-1',
            },
        });
        const rows = tx.companyHolidayEmployee.createMany.mock.calls[0][0].data;
        expect(rows).toEqual([
            {
                holidayId: 'hol-new',
                employeeId: 'emp-1',
                date: day('2026-11-20'),
                dailyRateSnapshot: dec(90000),
            },
            {
                holidayId: 'hol-new',
                employeeId: 'emp-2',
                date: day('2026-11-20'),
                dailyRateSnapshot: null,
            },
            {
                holidayId: 'hol-new',
                employeeId: 'emp-3',
                date: day('2026-11-20'),
                dailyRateSnapshot: null,
            },
        ]);
    });

    it('writes the audit inside the same transaction', async () => {
        tx.employee.findMany.mockResolvedValue([employee('emp-1')]);

        await create();

        expect(auditCall().tx).toBe(tx);
        expect(auditCall()).toMatchObject({
            userId: 'user-1',
            action: 'COMPANY_HOLIDAY_CREATED',
            entityType: 'CompanyHoliday',
            entityId: 'hol-new',
            changes: {
                before: null,
                after: {
                    date: '2026-11-20',
                    name: 'Cuti Bersama',
                    isPaid: true,
                },
                addedEmployeeIds: ['emp-1'],
                removedEmployeeIds: [],
            },
        });
    });

    it('rejects an inactive employee by name', async () => {
        tx.employee.findMany.mockResolvedValue([
            employee('emp-1', { status: 'INACTIVE' }),
        ]);

        await expect(create()).rejects.toThrow(
            'Karyawan tidak aktif tidak bisa ditambahkan: Nama emp-1',
        );
        expect(tx.companyHoliday.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown employee', async () => {
        await expect(create()).rejects.toThrow(/tidak ditemukan/);
        expect(tx.companyHoliday.create).not.toHaveBeenCalled();
    });

    it('names the employee and the holiday they already have that day', async () => {
        tx.employee.findMany.mockResolvedValue([employee('emp-1')]);
        tx.companyHolidayEmployee.findMany.mockResolvedValue([
            {
                employee: { name: 'Ani' },
                holiday: { name: 'Libur Gudang' },
            },
        ]);

        await expect(create()).rejects.toThrow(
            'Sudah tercatat libur lain pada tanggal ini: Ani (Libur Gudang)',
        );
        expect(tx.companyHolidayEmployee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    employeeId: { in: ['emp-1'] },
                    date: day('2026-11-20'),
                    holidayId: undefined,
                },
            }),
        );
        expect(tx.companyHoliday.create).not.toHaveBeenCalled();
    });

    it('turns a unique violation race into a friendly message', async () => {
        db.$transaction.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('dup', {
                code: 'P2002',
                clientVersion: 'test',
            }),
        );

        const promise = create();

        await expect(promise).rejects.toBeInstanceOf(BusinessRuleError);
        await expect(create()).rejects.toThrow(/Muat ulang halaman/);
    });

    it('passes other database errors through', async () => {
        db.$transaction.mockRejectedValue(new Error('boom'));

        await expect(create()).rejects.toThrow('boom');
    });
});

describe('CompanyHolidayService.update', () => {
    beforeEach(() => {
        tx.companyHoliday.findUnique.mockResolvedValue(
            storedHoliday(['emp-1', 'emp-2']),
        );
    });

    it('locks the holiday before reading it', async () => {
        await update({ employeeIds: ['emp-1', 'emp-2'] });

        expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            tx.companyHoliday.findUnique.mock.invocationCallOrder[0],
        );
        expect(tx.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
    });

    it('keeps old snapshots, including for employees now inactive', async () => {
        await update({ employeeIds: ['emp-1', 'emp-2'], name: 'Baru' });

        expect(tx.employee.findMany).not.toHaveBeenCalled();
        expect(tx.companyHolidayEmployee.createMany).not.toHaveBeenCalled();
        expect(tx.companyHolidayEmployee.deleteMany).not.toHaveBeenCalled();
        expect(tx.companyHolidayEmployee.updateMany).not.toHaveBeenCalled();
        expect(tx.companyHoliday.update).toHaveBeenCalledWith({
            where: { id: 'hol-1' },
            data: { date: day('2026-11-20'), name: 'Baru', isPaid: true },
        });
    });

    it('removes and adds only the changed employees', async () => {
        tx.employee.findMany.mockResolvedValue([employee('emp-3')]);

        await update({ employeeIds: ['emp-2', 'emp-3'] });

        expect(tx.employee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: { in: ['emp-3'] } } }),
        );
        expect(tx.companyHolidayEmployee.deleteMany).toHaveBeenCalledWith({
            where: { holidayId: 'hol-1', employeeId: { in: ['emp-1'] } },
        });
        expect(tx.companyHolidayEmployee.createMany).toHaveBeenCalledWith({
            data: [
                {
                    holidayId: 'hol-1',
                    employeeId: 'emp-3',
                    date: day('2026-11-20'),
                    dailyRateSnapshot: dec(90000),
                },
            ],
        });
        expect(auditCall().tx).toBe(tx);
        expect(auditCall()).toMatchObject({
            action: 'COMPANY_HOLIDAY_UPDATED',
            changes: {
                before: { isPaid: false },
                after: { isPaid: true },
                addedEmployeeIds: ['emp-3'],
                removedEmployeeIds: ['emp-1'],
            },
        });
    });

    it('rejects adding an inactive employee', async () => {
        tx.employee.findMany.mockResolvedValue([
            employee('emp-3', { status: 'INACTIVE' }),
        ]);

        await expect(
            update({ employeeIds: ['emp-1', 'emp-2', 'emp-3'] }),
        ).rejects.toThrow(/tidak aktif/);
        expect(tx.companyHoliday.update).not.toHaveBeenCalled();
    });

    it('moves every kept row to the new date after checking conflicts there', async () => {
        await update({ date: '2026-11-21', employeeIds: ['emp-1', 'emp-2'] });

        expect(tx.companyHolidayEmployee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    employeeId: { in: ['emp-1', 'emp-2'] },
                    date: day('2026-11-21'),
                    holidayId: { not: 'hol-1' },
                },
            }),
        );
        expect(tx.companyHolidayEmployee.updateMany).toHaveBeenCalledWith({
            where: { holidayId: 'hol-1' },
            data: { date: day('2026-11-21') },
        });
    });

    it('rejects a new date where a kept employee already has a holiday', async () => {
        tx.companyHolidayEmployee.findMany.mockResolvedValue([
            { employee: { name: 'Ani' }, holiday: { name: 'Natal' } },
        ]);

        await expect(
            update({ date: '2026-11-21', employeeIds: ['emp-1', 'emp-2'] }),
        ).rejects.toThrow('Ani (Natal)');
        expect(tx.companyHolidayEmployee.updateMany).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('reports a holiday that no longer exists', async () => {
        tx.$queryRaw.mockResolvedValue([]);

        await expect(update()).rejects.toBeInstanceOf(NotFoundError);
    });

    it('turns a unique violation race into a friendly message', async () => {
        db.$transaction.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('dup', {
                code: 'P2002',
                clientVersion: 'test',
            }),
        );

        await expect(update()).rejects.toBeInstanceOf(BusinessRuleError);
    });
});

describe('CompanyHolidayService.remove', () => {
    it('hard deletes the holiday and audits its full content in the transaction', async () => {
        tx.companyHoliday.findUnique.mockResolvedValue(storedHoliday(['emp-1']));

        await remove();

        expect(tx.companyHoliday.delete).toHaveBeenCalledWith({
            where: { id: 'hol-1' },
        });
        expect(auditCall().tx).toBe(tx);
        expect(auditCall()).toMatchObject({
            action: 'COMPANY_HOLIDAY_DELETED',
            entityId: 'hol-1',
            changes: {
                before: {
                    date: '2026-11-20',
                    name: 'Cuti Bersama',
                    isPaid: false,
                    employees: [
                        {
                            employeeId: 'emp-1',
                            dailyRateSnapshot: '70000',
                        },
                    ],
                },
                after: null,
                removedEmployeeIds: ['emp-1'],
            },
        });
    });

    it('reports a holiday that no longer exists', async () => {
        tx.$queryRaw.mockResolvedValue([]);

        await expect(remove()).rejects.toBeInstanceOf(NotFoundError);
        expect(tx.companyHoliday.delete).not.toHaveBeenCalled();
    });
});

describe('CompanyHolidayService.list', () => {
    it('returns newest first as plain values without any rate', async () => {
        db.companyHoliday.findMany.mockResolvedValue([
            {
                id: 'hol-1',
                date: day('2026-11-20'),
                name: 'Cuti Bersama',
                isPaid: true,
                employees: [
                    {
                        employee: {
                            id: 'emp-1',
                            code: 'K-001',
                            name: 'Ani',
                            status: 'INACTIVE',
                        },
                    },
                ],
            },
        ]);

        const rows = await CompanyHolidayService.list(asDb());

        expect(rows).toEqual([
            {
                id: 'hol-1',
                date: '2026-11-20',
                name: 'Cuti Bersama',
                isPaid: true,
                employees: [
                    { id: 'emp-1', code: 'K-001', name: 'Ani', isActive: false },
                ],
            },
        ]);
        expect(db.companyHoliday.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
                take: 200,
            }),
        );
    });
});
