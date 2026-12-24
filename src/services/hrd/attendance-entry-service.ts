/**
 * Tambah kehadiran yang terlewat oleh HRD. Otorisasi dilakukan pemanggil
 * (server action). Record lama tidak pernah diubah; create dan audit berada di
 * satu transaksi dengan baris karyawan terkunci.
 */

import { Prisma, type PrismaClient, type WorkShift } from '@prisma/client';
import {
    BusinessRuleError,
    NotFoundError,
    ValidationError,
} from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    computeAttendanceFields,
    type AttendanceRecordWithRelations,
} from './attendance-service';
import {
    findAssignedShifts,
    parseRosterDate,
} from './attendance-roster-service';
import {
    assertEntryDate,
    assertNotInFuture,
    findSameDayConflict,
    hasTimeOverlap,
    parseAttendanceEntry,
    resolveEntryTimes,
    selectRatesOnDate,
    type AttendanceEntryInput,
    type EntryTimes,
    type RateSnapshot,
} from './attendance-entry-rules';
import { shiftDate, toUtcMidnight } from './overtime-request-rules';
import { wibDateStringFrom } from './shift-window';

export const ATTENDANCE_ADDED_ACTION = 'ATTENDANCE_ADDED';
const DUPLICATE_MESSAGE = 'Kehadiran shift ini sudah ada. Gunakan Koreksi Jam';

export interface AddedAttendance {
    id: string;
    /** YYYY-MM-DD (WIB). */
    workDate: string;
}

export interface AttendanceEntryOption {
    employeeId: string;
    name: string;
    code: string;
    assignedShiftId: string | null;
}

async function lockEmployee(
    tx: Prisma.TransactionClient,
    employeeId: string,
): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${employeeId} FOR UPDATE`;
}

async function findEligibleEmployee(
    tx: Prisma.TransactionClient,
    input: AttendanceEntryInput,
) {
    const employee = await tx.employee.findUnique({
        where: { id: input.employeeId },
        select: {
            name: true,
            code: true,
            status: true,
            joinDate: true,
            payType: true,
            dailyRate: true,
            overtimeHourlyRate: true,
            standardDayHours: true,
        },
    });
    if (!employee) throw new NotFoundError('Karyawan');
    if (employee.status !== 'ACTIVE') {
        throw new BusinessRuleError('Karyawan tidak aktif');
    }
    const { joinDate } = employee;
    if (joinDate && wibDateStringFrom(joinDate) > input.workDate) {
        throw new BusinessRuleError(
            'Karyawan belum bergabung pada tanggal ini',
        );
    }
    return employee;
}

async function findActiveShift(
    tx: Prisma.TransactionClient,
    workShiftId: string,
): Promise<WorkShift> {
    const shift = await tx.workShift.findUnique({ where: { id: workShiftId } });
    if (!shift) throw new NotFoundError('Shift');
    if (shift.status !== 'ACTIVE') {
        throw new BusinessRuleError('Shift tidak aktif');
    }
    return shift;
}

/** Tolak konflik; hasilnya menandai apakah ini shift kedua di hari itu. */
async function checkConflicts(
    tx: Prisma.TransactionClient,
    input: AttendanceEntryInput,
    times: EntryTimes,
): Promise<{ isOvertimeShift: boolean }> {
    const records = await tx.attendanceRecord.findMany({
        where: {
            employeeId: input.employeeId,
            workDate: {
                gte: toUtcMidnight(shiftDate(input.workDate, -1)),
                lte: toUtcMidnight(shiftDate(input.workDate, 1)),
            },
        },
        select: {
            workDate: true,
            workShiftId: true,
            status: true,
            clockInAt: true,
            clockOutAt: true,
        },
    });
    const sameDay = records.filter(
        (r) => r.workDate.toISOString().slice(0, 10) === input.workDate,
    );
    const conflict = findSameDayConflict(sameDay, input.workShiftId);
    if (conflict) throw new BusinessRuleError(conflict);
    if (hasTimeOverlap(times, records)) {
        throw new BusinessRuleError(
            'Jamnya bertabrakan dengan kehadiran lain milik karyawan ini',
        );
    }
    return { isOvertimeShift: sameDay.some((r) => r.status === 'PRESENT') };
}

/** Jam dan upah lewat rumus yang sama dengan clock-out dan Koreksi Jam. */
function computeFields(
    input: AttendanceEntryInput,
    shift: WorkShift,
    times: EntryTimes,
    rates: RateSnapshot,
) {
    const snapshot = {
        standardDayHours: new Prisma.Decimal(rates.standardDayHours),
        dailyRateSnapshot: new Prisma.Decimal(rates.dailyRate),
        overtimeRateSnapshot: new Prisma.Decimal(rates.overtimeHourlyRate),
    };
    const computed = computeAttendanceFields({
        ...snapshot,
        ...times,
        employeeId: input.employeeId,
        status: 'PRESENT',
        workShift: shift,
    } as unknown as AttendanceRecordWithRelations);
    return { ...snapshot, ...computed };
}

function describeEntry(
    input: AttendanceEntryInput,
    employee: { name: string; code: string },
    shiftName: string,
): string {
    return `Tambah kehadiran ${employee.name} (${employee.code}) tanggal ${input.workDate}, shift ${shiftName}, ${input.clockIn}-${input.clockOut}. Alasan: ${input.reason}`;
}

async function createInTransaction(
    tx: Prisma.TransactionClient,
    input: AttendanceEntryInput,
    userId: string,
    now: Date,
): Promise<AddedAttendance> {
    await lockEmployee(tx, input.employeeId);
    const employee = await findEligibleEmployee(tx, input);
    const shift = await findActiveShift(tx, input.workShiftId);
    const times = resolveEntryTimes(input, shift);
    assertNotInFuture(times.clockOutAt, now);
    const { isOvertimeShift } = await checkConflicts(tx, input, times);
    const history = await tx.employeeSalaryHistory.findMany({
        where: { employeeId: input.employeeId },
        orderBy: { changedAt: 'asc' },
    });
    const rates = selectRatesOnDate(history, employee, input.workDate);
    const record = await tx.attendanceRecord.create({
        data: {
            employeeId: input.employeeId,
            workDate: toUtcMidnight(input.workDate),
            workShiftId: input.workShiftId,
            ...times,
            ...computeFields(input, shift, times, rates),
            status: 'PRESENT',
            source: 'MANUAL',
            createdById: userId,
            notes: input.reason,
            isOvertimeShift,
        },
        select: { id: true },
    });
    await logActivity({
        userId,
        action: ATTENDANCE_ADDED_ACTION,
        entityType: 'AttendanceRecord',
        entityId: record.id,
        details: describeEntry(input, employee, shift.name),
        tx,
    });
    return { id: record.id, workDate: input.workDate };
}

function isUniqueViolation(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
    );
}

export async function addAttendance(
    db: PrismaClient,
    input: unknown,
    userId: string,
    now: Date = new Date(),
): Promise<AddedAttendance> {
    const entry = parseAttendanceEntry(input);
    assertEntryDate(entry.workDate, wibDateStringFrom(now));
    try {
        return await db.$transaction((tx) =>
            createInTransaction(tx, entry, userId, now),
        );
    } catch (error) {
        if (isUniqueViolation(error)) {
            throw new BusinessRuleError(DUPLICATE_MESSAGE);
        }
        throw error;
    }
}

/**
 * Pilihan karyawan untuk satu tanggal: ACTIVE dan sudah bergabung. Berbeda dari
 * daftar "Belum absen", hari Minggu dan yang sudah punya record tetap ikut.
 */
export async function listAttendanceEntryOptions(
    db: PrismaClient,
    workDate: string,
): Promise<AttendanceEntryOption[]> {
    const date = parseRosterDate(workDate);
    if (!date) throw new ValidationError('Tanggal tidak valid');
    const dayEnd = new Date(`${shiftDate(workDate, 1)}T00:00:00+07:00`);

    const employees = await db.employee.findMany({
        where: {
            status: 'ACTIVE',
            OR: [{ joinDate: null }, { joinDate: { lt: dayEnd } }],
        },
        select: { id: true, name: true, code: true },
        orderBy: { code: 'asc' },
    });
    const shifts = await findAssignedShifts(
        db,
        employees.map((e) => e.id),
        date,
    );
    return employees.map((e) => ({
        employeeId: e.id,
        name: e.name,
        code: e.code,
        assignedShiftId: shifts.get(e.id)?.id ?? null,
    }));
}
