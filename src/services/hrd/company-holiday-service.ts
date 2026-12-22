/**
 * Libur perusahaan: satu tanggal, satu nama, daftar karyawan yang diliburkan.
 * Dibaca mesin gaji mingguan. Tulis selalu dalam satu transaksi + logActivity;
 * baris induk dikunci saat ubah/hapus supaya tanggal anak tidak pernah berbeda.
 */

import { Prisma, type PrismaClient } from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    dailyRateSnapshotFor,
    diffHolidayEmployees,
    formatConflictMessage,
    type CompanyHolidayInput,
} from './company-holiday-rules';
import { toUtcMidnight } from './overtime-request-rules';

type Tx = Prisma.TransactionClient;

export const COMPANY_HOLIDAY_ENTITY = 'CompanyHoliday';
const HOLIDAY_LIST_LIMIT = 200;
const RACE_MESSAGE =
    'Ada karyawan yang baru saja dicatat libur lain di tanggal ini. Muat ulang halaman, lalu coba lagi.';

export interface CompanyHolidayView {
    id: string;
    date: string;
    name: string;
    isPaid: boolean;
    employees: Array<{
        id: string;
        code: string;
        name: string;
        isActive: boolean;
    }>;
}

function dateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function summaryOf(holiday: { date: Date; name: string; isPaid: boolean }) {
    return {
        date: dateKey(holiday.date),
        name: holiday.name,
        isPaid: holiday.isPaid,
    };
}

function describeHoliday(
    holiday: { date: Date; name: string; isPaid: boolean },
    employeeCount: number,
): string {
    const pay = holiday.isPaid ? 'dibayar' : 'tidak dibayar';
    return `${dateKey(holiday.date)} — ${holiday.name} (${pay}), ${employeeCount} karyawan`;
}

/** Karyawan yang akan ditambahkan: semuanya harus ada dan aktif. */
async function loadNewEmployees(tx: Tx, ids: string[]) {
    if (ids.length === 0) return [];
    const employees = await tx.employee.findMany({
        where: { id: { in: ids } },
        select: {
            id: true,
            name: true,
            status: true,
            payType: true,
            dailyRate: true,
        },
    });
    if (employees.length !== ids.length) {
        throw new BusinessRuleError(
            'Ada karyawan yang tidak ditemukan. Muat ulang halaman.',
        );
    }
    const inactive = employees.filter((e) => e.status !== 'ACTIVE');
    if (inactive.length > 0) {
        throw new BusinessRuleError(
            `Karyawan tidak aktif tidak bisa ditambahkan: ${inactive.map((e) => e.name).join(', ')}`,
        );
    }
    return employees;
}

async function assertNoOtherHoliday(
    tx: Tx,
    employeeIds: string[],
    date: Date,
    currentHolidayId?: string,
) {
    const conflicts = await tx.companyHolidayEmployee.findMany({
        where: {
            employeeId: { in: employeeIds },
            date,
            holidayId: currentHolidayId ? { not: currentHolidayId } : undefined,
        },
        select: {
            employee: { select: { name: true } },
            holiday: { select: { name: true } },
        },
        orderBy: { employee: { name: 'asc' } },
    });
    if (conflicts.length === 0) return;
    throw new BusinessRuleError(
        formatConflictMessage(
            conflicts.map((c) => ({
                employeeName: c.employee.name,
                holidayName: c.holiday.name,
            })),
        ),
    );
}

async function addEmployees(
    tx: Tx,
    holidayId: string,
    date: Date,
    employees: Awaited<ReturnType<typeof loadNewEmployees>>,
) {
    if (employees.length === 0) return;
    await tx.companyHolidayEmployee.createMany({
        data: employees.map((employee) => ({
            holidayId,
            employeeId: employee.id,
            date,
            dailyRateSnapshot: dailyRateSnapshotFor(employee),
        })),
    });
}

/** Kunci baris induk dulu, baru baca: perubahan bersamaan jadi bergiliran. */
async function lockHoliday(tx: Tx, id: string) {
    const locked = await tx.$queryRaw<
        Array<{ id: string }>
    >`SELECT id FROM "CompanyHoliday" WHERE id = ${id} FOR UPDATE`;
    const holiday =
        locked.length > 0
            ? await tx.companyHoliday.findUnique({
                  where: { id },
                  include: {
                      employees: {
                          select: {
                              employeeId: true,
                              dailyRateSnapshot: true,
                          },
                      },
                  },
              })
            : null;
    if (!holiday) throw new NotFoundError('Libur perusahaan');
    return holiday;
}

interface WriteParams {
    input: CompanyHolidayInput;
    userId: string;
}

async function createInTx(tx: Tx, { input, userId }: WriteParams) {
    const date = toUtcMidnight(input.date);
    const employees = await loadNewEmployees(tx, input.employeeIds);
    await assertNoOtherHoliday(tx, input.employeeIds, date);

    const data = { date, name: input.name, isPaid: input.isPaid };
    const created = await tx.companyHoliday.create({
        data: { ...data, createdById: userId },
    });
    await addEmployees(tx, created.id, date, employees);
    await logActivity({
        tx,
        userId,
        action: 'COMPANY_HOLIDAY_CREATED',
        entityType: COMPANY_HOLIDAY_ENTITY,
        entityId: created.id,
        details: `Catat libur perusahaan ${describeHoliday(data, employees.length)}`,
        changes: {
            before: null,
            after: summaryOf(data),
            addedEmployeeIds: input.employeeIds,
            removedEmployeeIds: [],
        },
    });
    return { id: created.id };
}

/** Baris yang bertahan hanya berganti tanggal; snapshot tarifnya tetap. */
async function applyRowChanges(
    tx: Tx,
    current: { id: string; date: Date },
    date: Date,
    removed: string[],
) {
    if (removed.length > 0) {
        await tx.companyHolidayEmployee.deleteMany({
            where: { holidayId: current.id, employeeId: { in: removed } },
        });
    }
    if (current.date.getTime() !== date.getTime()) {
        await tx.companyHolidayEmployee.updateMany({
            where: { holidayId: current.id },
            data: { date },
        });
    }
}

async function updateInTx(tx: Tx, id: string, { input, userId }: WriteParams) {
    const current = await lockHoliday(tx, id);
    const date = toUtcMidnight(input.date);
    const { added, removed } = diffHolidayEmployees(
        current.employees.map((e) => e.employeeId),
        input.employeeIds,
    );
    const newEmployees = await loadNewEmployees(tx, added);
    await assertNoOtherHoliday(tx, input.employeeIds, date, id);

    const data = { date, name: input.name, isPaid: input.isPaid };
    await tx.companyHoliday.update({ where: { id }, data });
    await applyRowChanges(tx, current, date, removed);
    await addEmployees(tx, id, date, newEmployees);
    await logActivity({
        tx,
        userId,
        action: 'COMPANY_HOLIDAY_UPDATED',
        entityType: COMPANY_HOLIDAY_ENTITY,
        entityId: id,
        details: `Ubah libur perusahaan ${describeHoliday(data, input.employeeIds.length)}`,
        changes: {
            before: summaryOf(current),
            after: summaryOf(data),
            addedEmployeeIds: added,
            removedEmployeeIds: removed,
        },
    });
    return { id };
}

async function removeInTx(tx: Tx, id: string, userId: string) {
    const current = await lockHoliday(tx, id);
    const employees = current.employees.map((e) => ({
        employeeId: e.employeeId,
        dailyRateSnapshot: e.dailyRateSnapshot?.toString() ?? null,
    }));
    await tx.companyHoliday.delete({ where: { id } });
    await logActivity({
        tx,
        userId,
        action: 'COMPANY_HOLIDAY_DELETED',
        entityType: COMPANY_HOLIDAY_ENTITY,
        entityId: id,
        details: `Hapus libur perusahaan ${describeHoliday(current, employees.length)}`,
        changes: {
            before: { ...summaryOf(current), employees },
            after: null,
            addedEmployeeIds: [],
            removedEmployeeIds: employees.map((e) => e.employeeId),
        },
    });
    return { id };
}

/** Balapan yang lolos dari pemeriksaan ditangkap unique (employeeId, date). */
async function withFriendlyRace<T>(run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            throw new BusinessRuleError(RACE_MESSAGE);
        }
        throw error;
    }
}

export const CompanyHolidayService = {
    /** Terbaru dulu. Tarif sengaja tidak ikut dikirim ke layar. */
    async list(db: PrismaClient): Promise<CompanyHolidayView[]> {
        const rows = await db.companyHoliday.findMany({
            orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
            take: HOLIDAY_LIST_LIMIT,
            include: {
                employees: {
                    orderBy: { employee: { name: 'asc' } },
                    select: {
                        employee: {
                            select: {
                                id: true,
                                code: true,
                                name: true,
                                status: true,
                            },
                        },
                    },
                },
            },
        });
        return rows.map((row) => ({
            id: row.id,
            ...summaryOf(row),
            employees: row.employees.map(({ employee }) => ({
                id: employee.id,
                code: employee.code,
                name: employee.name,
                isActive: employee.status === 'ACTIVE',
            })),
        }));
    },

    create(db: PrismaClient, params: WriteParams) {
        return withFriendlyRace(() =>
            db.$transaction((tx) => createInTx(tx, params)),
        );
    },

    update(db: PrismaClient, params: WriteParams & { id: string }) {
        return withFriendlyRace(() =>
            db.$transaction((tx) => updateInTx(tx, params.id, params)),
        );
    },

    remove(db: PrismaClient, params: { id: string; userId: string }) {
        return db.$transaction((tx) =>
            removeInTx(tx, params.id, params.userId),
        );
    },
};
