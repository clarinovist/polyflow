/**
 * Perkiraan jam lembur yang dibayar untuk daftar pengajuan HRD.
 *
 * Tidak memuat rumus gaji sendiri: jam dihitung dengan fungsi yang sama dengan
 * gaji mingguan (applyOvertimeRule, allocateManualOvertime) dan dirangkai dengan
 * urutan input yang sama seperti payroll-service. Dua keputusan payroll ikut
 * ditiru supaya angkanya sama:
 * - Hanya karyawan harian memakai aturan lembur tenant; yang lain memakai aturan
 *   bawaan (Otomatis, tanpa toleransi).
 * - Tarif lembur record = snapshot, atau tarif bawaan dari upah harian.
 * Tes paritas (__tests__/overtime-payable-parity.test.ts) membandingkan hasilnya dengan
 * PayrollService.getWeeklyPayrollByDate untuk data yang sama.
 */

import type { PrismaClient } from '@prisma/client';
import {
    allocateManualOvertime,
    sumHoursByDate,
    type OvertimeAllocationRecord,
} from './manual-overtime';
import { applyOvertimeRule, type AdjustedOvertime } from './overtime-rule';
import { round2 } from './payroll-monthly-math';
import { defaultOvertimeHourlyRate } from './shift-window';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from './weekly-payroll-policy';

type OvertimeRuleSet = WeeklyPayrollPolicy['overtime'];
type NumberLike = { toNumber?: () => number } | number | null | undefined;

const FALLBACK_STANDARD_DAY_HOURS = 8;
const DAILY_PAY_TYPE = 'DAILY';

/** Record absensi seperti yang dibaca payroll, dengan angka sudah berupa number. */
export interface EstimateAttendanceRecord {
    workDate: Date;
    status: string;
    clockInAt: Date | null;
    isOvertimeShift: boolean;
    overtimeHours: number;
    overtimeEarnings: number;
    dailyRateSnapshot: number;
    overtimeRateSnapshot: number;
    standardDayHours: number;
    shiftStartTime: string;
}

export interface OvertimeRowRef {
    employeeId: string;
    workDate: Date;
    payType: string | undefined;
}

export interface OvertimeHoursOfDate {
    /** Jam lembur absensi setelah aturan toleransi/datang awal tenant. */
    attendanceHours: number;
    /** Jam yang masuk gaji menurut aturan lembur yang berlaku untuk karyawan itu. */
    paidHours: number;
}

function toNum(value: NumberLike): number {
    if (value == null) return 0;
    if (typeof value === 'number') return value;
    return value.toNumber ? value.toNumber() : 0;
}

export function dateKeyOf(date: Date): string {
    return date.toISOString().slice(0, 10);
}

/** Sama dengan overtimeRateOf di payroll-service. */
function overtimeRateOf(record: EstimateAttendanceRecord): number {
    if (record.overtimeRateSnapshot > 0) return record.overtimeRateSnapshot;
    const hours =
        record.standardDayHours > 0
            ? record.standardDayHours
            : FALLBACK_STANDARD_DAY_HOURS;
    return defaultOvertimeHourlyRate(record.dailyRateSnapshot, hours);
}

function adjustedOf(
    record: EstimateAttendanceRecord,
    rule: OvertimeRuleSet,
): AdjustedOvertime {
    return applyOvertimeRule(
        {
            overtimeHours: record.overtimeHours,
            overtimeEarnings: record.overtimeEarnings,
            clockInAt: record.clockInAt,
            workDate: record.workDate,
            shiftStartTime: record.shiftStartTime,
            isOvertimeShift: record.isOvertimeShift,
        },
        rule,
    );
}

function toAllocationRecord(
    record: EstimateAttendanceRecord,
    adjusted: AdjustedOvertime,
): OvertimeAllocationRecord {
    return {
        dateKey: dateKeyOf(record.workDate),
        isOvertimeShift: record.isOvertimeShift,
        clockInAt: record.clockInAt,
        overtimeHours: adjusted.overtimeHours,
        overtimeEarnings: adjusted.overtimeEarnings,
        isPresent: record.status === 'PRESENT',
        overtimeRate: overtimeRateOf(record),
    };
}

/** Aturan lembur yang dipakai payroll untuk jenis gaji ini. */
export function effectiveOvertimeRule(
    policy: WeeklyPayrollPolicy,
    payType: string | undefined,
): OvertimeRuleSet {
    return payType === DAILY_PAY_TYPE
        ? policy.overtime
        : DEFAULT_WEEKLY_PAYROLL_POLICY.overtime;
}

/** Jam dibayar per record, sejajar dengan `records`. */
function paidHoursPerRecord(
    records: readonly EstimateAttendanceRecord[],
    rule: OvertimeRuleSet,
    approvedHoursByDate: ReadonlyMap<string, number>,
): number[] {
    if (rule.source === 'NONE') return records.map(() => 0);
    const adjusted = records.map((record) => adjustedOf(record, rule));
    if (rule.source === 'AUTO') return adjusted.map((a) => a.overtimeHours);
    return allocateManualOvertime(
        records.map((record, index) =>
            toAllocationRecord(record, adjusted[index]),
        ),
        approvedHoursByDate,
        rule.manualBasis,
    ).map((pay) => pay.hours);
}

function addToDate(
    totals: Map<string, number>,
    record: EstimateAttendanceRecord,
    hours: number,
): void {
    const key = dateKeyOf(record.workDate);
    totals.set(key, round2((totals.get(key) ?? 0) + hours));
}

/**
 * Jam lembur per tanggal untuk SATU karyawan. `records` harus semua record
 * absensi pada tanggal yang dihitung (alokasi MANUAL bergantung pada urutan
 * record dalam tanggal itu).
 */
export function overtimeHoursByDate(params: {
    policy: WeeklyPayrollPolicy;
    payType: string | undefined;
    records: readonly EstimateAttendanceRecord[];
    approvedHoursByDate: ReadonlyMap<string, number>;
}): Map<string, OvertimeHoursOfDate> {
    const { policy, payType, records, approvedHoursByDate } = params;
    const rule = effectiveOvertimeRule(policy, payType);
    const paid = paidHoursPerRecord(records, rule, approvedHoursByDate);
    const attendance = new Map<string, number>();
    const payable = new Map<string, number>();
    records.forEach((record, index) => {
        addToDate(
            attendance,
            record,
            adjustedOf(record, policy.overtime).overtimeHours,
        );
        addToDate(payable, record, paid[index]);
    });
    return new Map(
        [...attendance].map(([key, attendanceHours]) => [
            key,
            { attendanceHours, paidHours: payable.get(key) ?? 0 },
        ]),
    );
}

/** Jam dibayar untuk satu pengajuan; null = belum/tidak ikut dibayar (MANUAL, bukan Disetujui). */
export function estimatedPaidHoursOf(params: {
    status: string;
    payType: string | undefined;
    policy: WeeklyPayrollPolicy;
    paidHours: number;
}): number | null {
    const { source } = effectiveOvertimeRule(params.policy, params.payType);
    if (source === 'MANUAL' && params.status !== 'APPROVED') return null;
    return params.paidHours;
}

export function overtimeKey(employeeId: string, dateKey: string): string {
    return `${employeeId}|${dateKey}`;
}

function groupBy<T>(
    items: readonly T[],
    keyOf: (item: T) => string,
): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return groups;
}

async function loadAttendance(
    db: PrismaClient,
    rows: readonly OvertimeRowRef[],
) {
    const times = rows.map((r) => r.workDate.getTime());
    const records = await db.attendanceRecord.findMany({
        where: {
            employeeId: { in: [...new Set(rows.map((r) => r.employeeId))] },
            workDate: {
                gte: new Date(Math.min(...times)),
                lte: new Date(Math.max(...times)),
            },
        },
        select: {
            employeeId: true,
            workDate: true,
            status: true,
            overtimeHours: true,
            overtimeEarnings: true,
            clockInAt: true,
            isOvertimeShift: true,
            dailyRateSnapshot: true,
            overtimeRateSnapshot: true,
            standardDayHours: true,
            workShift: { select: { startTime: true } },
        },
    });
    return records.map((r) => ({
        employeeId: r.employeeId,
        record: {
            workDate: r.workDate,
            status: r.status,
            clockInAt: r.clockInAt,
            isOvertimeShift: r.isOvertimeShift,
            overtimeHours: toNum(r.overtimeHours),
            overtimeEarnings: toNum(r.overtimeEarnings),
            dailyRateSnapshot: toNum(r.dailyRateSnapshot),
            overtimeRateSnapshot: toNum(r.overtimeRateSnapshot),
            standardDayHours: toNum(r.standardDayHours),
            shiftStartTime: r.workShift.startTime,
        } satisfies EstimateAttendanceRecord,
    }));
}

/** Jam disetujui per karyawan dan tanggal, seperti yang dibaca payroll (hanya MANUAL). */
async function loadApprovedHours(
    db: PrismaClient,
    rows: readonly OvertimeRowRef[],
    policy: WeeklyPayrollPolicy,
): Promise<Map<string, Map<string, number>>> {
    if (policy.overtime.source !== 'MANUAL') return new Map();
    const times = rows.map((r) => r.workDate.getTime());
    const approved = await db.overtimeRequest.findMany({
        where: {
            employeeId: { in: [...new Set(rows.map((r) => r.employeeId))] },
            status: 'APPROVED',
            workDate: {
                gte: new Date(Math.min(...times)),
                lte: new Date(Math.max(...times)),
            },
        },
        select: { employeeId: true, workDate: true, hours: true },
    });
    const byEmployee = groupBy(approved, (r) => r.employeeId);
    return new Map(
        [...byEmployee].map(([employeeId, list]) => [
            employeeId,
            sumHoursByDate(
                list.map((r) => ({
                    workDate: r.workDate,
                    hours: toNum(r.hours),
                })),
            ),
        ]),
    );
}

/** Jam lembur absensi dan jam dibayar per karyawan+tanggal untuk baris daftar. */
export async function loadOvertimeHours(
    db: PrismaClient,
    rows: readonly OvertimeRowRef[],
    policy: WeeklyPayrollPolicy,
): Promise<Map<string, OvertimeHoursOfDate>> {
    if (rows.length === 0) return new Map();
    const [attendance, approved] = await Promise.all([
        loadAttendance(db, rows),
        loadApprovedHours(db, rows, policy),
    ]);
    const payTypeOf = new Map(rows.map((r) => [r.employeeId, r.payType]));
    const result = new Map<string, OvertimeHoursOfDate>();
    for (const [employeeId, list] of groupBy(attendance, (a) => a.employeeId)) {
        const byDate = overtimeHoursByDate({
            policy,
            payType: payTypeOf.get(employeeId),
            records: list.map((a) => a.record),
            approvedHoursByDate: approved.get(employeeId) ?? new Map(),
        });
        byDate.forEach((hours, dateKey) =>
            result.set(overtimeKey(employeeId, dateKey), hours),
        );
    }
    return result;
}
