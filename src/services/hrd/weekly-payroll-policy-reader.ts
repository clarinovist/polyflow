/**
 * Pembaca aturan gaji mingguan dan data pendukungnya (izin disetujui, penerima
 * premi hadir). Hanya membaca; penyimpanan + audit ada di
 * weekly-payroll-policy-writer.ts supaya modul ini tetap ringan untuk payroll-service.
 */

import type { EmployeePayType, Prisma } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import { getLateGraceMinutes } from './attendance-location';
import { sumHoursByDate } from './manual-overtime';
import type { ApprovedLeaveInput } from './payroll-attendance-basis';
import { wibDateFrom } from './shift-window';
import type { WeeklyHoliday } from './weekly-holiday';
import type { WeeklyLoanLine } from './weekly-loan-deduction';
import { loadWeeklyLoans } from './weekly-loan-deduction-reader';
import {
    WEEKLY_PAYROLL_POLICY_KEY,
    parseWeeklyPayrollPolicyDetailed,
    type ParsedWeeklyPayrollPolicy,
    type WeeklyPayrollContext,
    type WeeklyPayrollPolicy,
} from './weekly-payroll-policy';

/** PrismaClient maupun klien transaksi. */
type DbClient = Prisma.TransactionClient;

const LATE_GRACE_SETTING_KEY = 'attendance.lateGraceMinutes';

export interface WeeklyPayrollSources {
    /** Izin APPROVED yang beririsan dengan minggu gajian, per karyawan. */
    leavesByEmployee: ReadonlyMap<string, readonly ApprovedLeaveInput[]>;
    /** Penerima premi hadir; kosong selama premi hadir tidak aktif. */
    bonusByEmployee: ReadonlyMap<string, { amount: number | null }>;
    /** Kasbon untuk potongan dan saldo akhir minggu. */
    loansByEmployee: ReadonlyMap<string, readonly WeeklyLoanLine[]>;
    /**
     * Jam lembur disetujui per tanggal ('YYYY-MM-DD'), per karyawan. Kosong
     * kecuali aturan lembur = MANUAL.
     */
    approvedOvertimeByEmployee: ReadonlyMap<
        string,
        ReadonlyMap<string, number>
    >;
    /** Libur perusahaan di minggu gajian, per karyawan. */
    holidaysByEmployee: ReadonlyMap<string, readonly WeeklyHoliday[]>;
}

export const EMPTY_WEEKLY_PAYROLL_SOURCES: WeeklyPayrollSources = Object.freeze(
    {
        leavesByEmployee: new Map<string, readonly ApprovedLeaveInput[]>(),
        bonusByEmployee: new Map<string, { amount: number | null }>(),
        loansByEmployee: new Map<string, readonly WeeklyLoanLine[]>(),
        approvedOvertimeByEmployee: new Map<
            string,
            ReadonlyMap<string, number>
        >(),
        holidaysByEmployee: new Map<string, readonly WeeklyHoliday[]>(),
    },
);

/**
 * Karyawan yang dikelola daftar penerima premi hadir: aktif, harian atau borongan.
 * Dipakai pembaca daftar dan penyimpanannya, supaya penerima di luar daftar ini
 * (sedang nonaktif, atau pindah ke bulanan) tidak ikut terhapus saat daftar disimpan.
 */
export const ATTENDANCE_BONUS_CANDIDATE_WHERE = {
    status: 'ACTIVE',
    payType: { in: ['DAILY', 'PIECE'] },
} satisfies Prisma.EmployeeWhereInput;

type DecimalLike = { toNumber(): number } | number | null;

/** Nominal Decimal dari Prisma menjadi number; null tetap null. */
export function toNullableAmount(value: DecimalLike): number | null {
    if (value === null) return null;
    return typeof value === 'number' ? value : value.toNumber();
}

/** Aturan tersimpan yang rusak tidak boleh diam-diam: catat, lalu pakai bawaan per bagian. */
function parseStoredPolicy(
    raw: string | null | undefined,
): ParsedWeeklyPayrollPolicy {
    const parsed = parseWeeklyPayrollPolicyDetailed(raw);
    if (parsed.invalidSections.length > 0) {
        logger.warn(
            'Aturan gaji mingguan tersimpan tidak valid; bagian terkait memakai bawaan',
            {
                module: 'WeeklyPayrollPolicy',
                invalidSections: parsed.invalidSections,
            },
        );
    }
    return parsed;
}

/** Aturan tenant beserta daftar bagian yang tidak terbaca (untuk halaman aturan). */
export async function readWeeklyPayrollPolicy(
    db: DbClient,
): Promise<ParsedWeeklyPayrollPolicy> {
    const row = await db.appSetting.findUnique({
        where: { key: WEEKLY_PAYROLL_POLICY_KEY },
        select: { value: true },
    });
    return parseStoredPolicy(row?.value);
}

export interface WeeklyPayrollSettings extends ParsedWeeklyPayrollPolicy {
    /** `attendance.lateGraceMinutes` milik tenant (dipakai aturan "telat"). */
    lateGraceMinutes: number;
}

/** Satu query: aturan gaji mingguan + toleransi telat absensi. */
export async function readWeeklyPayrollSettings(
    db: DbClient,
): Promise<WeeklyPayrollSettings> {
    const rows = await db.appSetting.findMany({
        where: {
            key: { in: [WEEKLY_PAYROLL_POLICY_KEY, LATE_GRACE_SETTING_KEY] },
        },
        select: { key: true, value: true },
    });
    const settings = Object.fromEntries(
        rows.map((row) => [row.key, row.value]),
    );
    return {
        ...parseStoredPolicy(settings[WEEKLY_PAYROLL_POLICY_KEY]),
        lateGraceMinutes: getLateGraceMinutes(settings),
    };
}

/** Konteks hitung gaji mingguan: aturan tenant, toleransi telat, dan hari ini (WIB). */
export async function loadWeeklyPayrollContext(
    db: DbClient,
    now: Date = new Date(),
): Promise<WeeklyPayrollContext> {
    const { policy, lateGraceMinutes } = await readWeeklyPayrollSettings(db);
    return { policy, lateGraceMinutes, today: wibDateFrom(now) };
}

function groupLeavesByEmployee(
    rows: readonly (ApprovedLeaveInput & { employeeId: string })[],
): Map<string, ApprovedLeaveInput[]> {
    const grouped = new Map<string, ApprovedLeaveInput[]>();
    for (const { employeeId, ...leave } of rows) {
        grouped.set(employeeId, [...(grouped.get(employeeId) ?? []), leave]);
    }
    return grouped;
}

function groupOvertimeByEmployee(
    rows: readonly { employeeId: string; workDate: Date; hours: DecimalLike }[],
): Map<string, ReadonlyMap<string, number>> {
    const grouped = new Map<string, { workDate: Date; hours: number }[]>();
    for (const row of rows) {
        const entry = {
            workDate: row.workDate,
            hours: toNullableAmount(row.hours) ?? 0,
        };
        grouped.set(row.employeeId, [
            ...(grouped.get(row.employeeId) ?? []),
            entry,
        ]);
    }
    return new Map(
        [...grouped].map(([employeeId, list]) => [
            employeeId,
            sumHoursByDate(list),
        ]),
    );
}

interface HolidayEmployeeRow {
    employeeId: string;
    date: Date;
    dailyRateSnapshot: DecimalLike;
    holiday: { name: string; isPaid: boolean };
}

function groupHolidaysByEmployee(
    rows: readonly HolidayEmployeeRow[],
): Map<string, readonly WeeklyHoliday[]> {
    const grouped = new Map<string, WeeklyHoliday[]>();
    for (const row of rows) {
        const holiday = {
            date: row.date.toISOString().slice(0, 10),
            name: row.holiday.name,
            isPaid: row.holiday.isPaid,
            dailyRate: toNullableAmount(row.dailyRateSnapshot) ?? 0,
        };
        grouped.set(row.employeeId, [
            ...(grouped.get(row.employeeId) ?? []),
            holiday,
        ]);
    }
    return grouped;
}

function findHolidayRows(
    db: DbClient,
    employeeIds: string[],
    weekStart: Date,
    weekEnd: Date,
) {
    return db.companyHolidayEmployee.findMany({
        where: {
            employeeId: { in: employeeIds },
            date: { gte: weekStart, lte: weekEnd },
        },
        select: {
            employeeId: true,
            date: true,
            dailyRateSnapshot: true,
            holiday: { select: { name: true, isPaid: true } },
        },
    });
}

/**
 * Jumlah query tetap berapa pun jumlah karyawan: izin yang disetujui, kasbon,
 * libur perusahaan, penerima premi hadir (hanya bila premi hadir aktif), dan lembur disetujui
 * (hanya bila aturan lembur = MANUAL).
 */
export async function loadWeeklyPayrollSources(
    db: DbClient,
    employeeIds: readonly string[],
    weekStart: Date,
    weekEnd: Date,
    policy: WeeklyPayrollPolicy,
): Promise<WeeklyPayrollSources> {
    if (employeeIds.length === 0) return EMPTY_WEEKLY_PAYROLL_SOURCES;
    const ids = [...employeeIds];

    const [leaves, recipients, loansByEmployee, overtime, holidays] =
        await Promise.all([
            db.leaveRequest.findMany({
                where: {
                    employeeId: { in: ids },
                    status: 'APPROVED',
                    startDate: { lte: weekEnd },
                    endDate: { gte: weekStart },
                },
                select: {
                    employeeId: true,
                    type: true,
                    startDate: true,
                    endDate: true,
                },
            }),
            policy.attendanceBonus.enabled
                ? db.employeeAttendanceBonus.findMany({
                      where: { employeeId: { in: ids } },
                      select: { employeeId: true, amount: true },
                  })
                : [],
            loadWeeklyLoans(db, ids, { weekStart, weekEnd }),
            policy.overtime.source === 'MANUAL'
                ? db.overtimeRequest.findMany({
                      where: {
                          employeeId: { in: ids },
                          status: 'APPROVED',
                          workDate: { gte: weekStart, lte: weekEnd },
                      },
                      select: { employeeId: true, workDate: true, hours: true },
                  })
                : [],
            findHolidayRows(db, ids, weekStart, weekEnd),
        ]);

    return {
        leavesByEmployee: groupLeavesByEmployee(leaves),
        bonusByEmployee: new Map(
            recipients.map((row) => [
                row.employeeId,
                { amount: toNullableAmount(row.amount) },
            ]),
        ),
        loansByEmployee,
        approvedOvertimeByEmployee: groupOvertimeByEmployee(overtime),
        holidaysByEmployee: groupHolidaysByEmployee(holidays),
    };
}

export interface AttendanceBonusCandidate {
    employeeId: string;
    code: string;
    name: string;
    payType: EmployeePayType;
    isRecipient: boolean;
    /** Nominal khusus; null = ikut nominal standar (atau bukan penerima). */
    amount: number | null;
}

/** Karyawan aktif harian/borongan beserta status penerima premi hadirnya. */
export async function listAttendanceBonusCandidates(
    db: DbClient,
): Promise<AttendanceBonusCandidate[]> {
    const employees = await db.employee.findMany({
        where: ATTENDANCE_BONUS_CANDIDATE_WHERE,
        select: {
            id: true,
            code: true,
            name: true,
            payType: true,
            attendanceBonus: { select: { amount: true } },
        },
        orderBy: { code: 'asc' },
    });
    return employees.map((employee) => ({
        employeeId: employee.id,
        code: employee.code,
        name: employee.name,
        payType: employee.payType,
        isRecipient: employee.attendanceBonus !== null,
        amount: employee.attendanceBonus
            ? toNullableAmount(employee.attendanceBonus.amount)
            : null,
    }));
}
