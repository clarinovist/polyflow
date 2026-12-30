import { EmployeePayType, PrismaClient, type Prisma } from '@prisma/client';
import { NotFoundError } from '@/lib/errors/errors';
import {
    joinDateToWibDate,
    todayWibDate,
} from '@/services/hrd/payroll-attendance-basis';
import { round2 } from '@/services/hrd/payroll-monthly-math';
import {
    applyOvertimeRule,
    type AdjustedOvertime,
    type OvertimeRule,
} from '@/services/hrd/overtime-rule';
import {
    allocateManualOvertime,
    NO_OVERTIME_PAY,
    type ManualOvertimePay,
    type OvertimeAllocationRecord,
} from '@/services/hrd/manual-overtime';
import {
    defaultOvertimeHourlyRate,
    wibDateStringFrom,
} from '@/services/hrd/shift-window';
import { payWeekFor } from '@/services/hrd/pay-period';
import { weekQueryRange } from '@/services/hrd/week-range';
import {
    buildWeeklyDays,
    type WeeklyDayRecordInput,
    type WeeklyPayrollDay,
} from '@/services/hrd/weekly-payroll-days';
import { applySundayWork } from '@/services/hrd/weekly-sunday-work';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    resolveDailyWage,
    resolveOvertimePay,
    type AttendanceBonusStatus,
    type WeeklyPayrollContext,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import {
    EMPTY_WEEKLY_PAYROLL_SOURCES,
    loadWeeklyPayrollContext,
    loadWeeklyPayrollSources,
    type WeeklyPayrollSources,
} from '@/services/hrd/weekly-payroll-policy-reader';
import { settleWeeklyPay } from '@/services/hrd/weekly-payroll-settlement';
import {
    totalDeducted,
    type WeeklyLoanLine,
} from '@/services/hrd/weekly-loan-deduction';

type PayrollExceptionReason = 'NO_ATTENDANCE' | 'RATE_MISSING';

interface PayrollRecord {
    date: Date;
    shiftName: string;
    status: string;
    actualHours: number | null;
    overtimeHours: number;
    dailyEarnings: number;
    overtimeEarnings: number;
    totalEarnings: number;
}

interface PiecePayrollLine {
    executionId: string;
    date: Date;
    machineType: string | null;
    quantityKg: number;
    ratePerKg: number | null;
    pieceEarnings: number | null;
    paid: boolean;
    reason?: PayrollExceptionReason;
}

export interface WeeklyPayroll {
    employeeId: string;
    employeeName: string;
    employeeCode: string;
    payType: EmployeePayType;
    weekStart: Date;
    weekEnd: Date;
    daysWorked: number;
    daysAbsent: number;
    totalActualHours: number;
    totalOvertimeHours: number;
    totalDailyEarnings: number;
    /** Upah libur dibayar; sudah termasuk di totalDailyEarnings. */
    totalHolidayPay: number;
    totalOvertimeEarnings: number;
    totalPieceEarnings: number;
    totalKgPaid: number;
    totalKgUnpaid: number;
    /** Gross from work (daily+OT or piece) before premi hadir, pembulatan, and BPJS. */
    totalEarnings: number;
    /** Premi hadir minggu ini; 0 bila tidak aktif, bukan penerima, atau syarat tidak terpenuhi. */
    attendanceBonus: number;
    attendanceBonusStatus: AttendanceBonusStatus;
    /** totalEarnings + attendanceBonus setelah pembulatan, sebelum potongan. */
    grossPay: number;
    /** grossPay − (totalEarnings + attendanceBonus); 0 bila total tidak dibulatkan. */
    roundingAdjustment: number;
    /**
     * BPJS employee deduction for this week, DAILY/PIECE participants only, following the
     * tenant's BPJS timing rule (default: the full monthly amount in the week that contains
     * month-end). 0 otherwise (including MONTHLY — handled by payslip bulanan).
     */
    bpjsDeduction: number;
    /** true when this week carries the BPJS deduction under the tenant's timing rule. */
    isBpjsWeek: boolean;
    /** Potongan kasbon yang sudah dicatat HRD untuk minggu ini (usulan tidak dihitung). */
    loanDeduction: number;
    /** grossPay − bpjsDeduction − loanDeduction */
    netPay: number;
    /** Kasbon untuk potongan dan saldo akhir minggu; kosong untuk karyawan bulanan. */
    loans: readonly WeeklyLoanLine[];
    /** Satu entri per tanggal minggu gajian: hadir/izin/alpa beserta nominalnya. */
    days: WeeklyPayrollDay[];
    records: PayrollRecord[];
    pieceLines: PiecePayrollLine[];
    exceptions: PiecePayrollLine[];
    /**
     * DAILY only: number of distinct work dates this week with a PRESENT record that has
     * clock-in but no clock-out and a wage of 0. Warning signal only — never feeds any
     * earnings figure. Always 0 for PIECE/MONTHLY.
     */
    incompleteDays: number;
    /** The work dates (YYYY-MM-DD, ascending) counted in `incompleteDays`. */
    incompleteDates: string[];
}

interface AttendanceForIncomplete {
    workDate: Date;
    status: string;
    clockInAt?: Date | null;
    clockOutAt?: Date | null;
    dailyEarnings?: { toNumber?: () => number } | number | null;
    totalEarnings?: { toNumber?: () => number } | number | null;
}

function toNum(
    v: { toNumber?: () => number } | number | null | undefined,
): number {
    if (v == null) return 0;
    if (typeof v === 'number') return v;
    return v.toNumber ? v.toNumber() : 0;
}

function dateKeyFromWorkDate(d: Date): string {
    // Attendance workDate is stored as date-only UTC midnight
    return d.toISOString().slice(0, 10);
}

function isIncompleteDay(r: AttendanceForIncomplete): boolean {
    if (r.status !== 'PRESENT') return false;
    if (!r.clockInAt || r.clockOutAt) return false;
    return toNum(r.totalEarnings) === 0 && toNum(r.dailyEarnings) === 0;
}

/** Sorted, de-duplicated work dates of open (no clock-out) zero-wage DAILY records. */
function collectIncompleteDates(
    payType: EmployeePayType,
    attendance: readonly AttendanceForIncomplete[],
): string[] {
    if (payType !== EmployeePayType.DAILY) return [];
    const dates = new Set(
        attendance
            .filter(isIncompleteDay)
            .map((r) => dateKeyFromWorkDate(r.workDate)),
    );
    return [...dates].sort();
}

/** Rekap satu minggu gajian: batas minggu dan aturan yang dipakai, plus baris per karyawan. */
export interface WeeklyPayrollWeek {
    weekStart: Date;
    weekEnd: Date;
    policy: WeeklyPayrollPolicy;
    rows: WeeklyPayroll[];
}

/** Aturan tenant dan data pendukung yang sudah dimuat untuk satu minggu gajian. */
export interface WeeklyPayrollOptions {
    context: WeeklyPayrollContext;
    /** Wajib bersama `context`: tanpa izin dan penerima premi, premi hadir terhitung salah. */
    sources: WeeklyPayrollSources;
}

type AttendanceWithShift = Prisma.AttendanceRecordGetPayload<{
    include: { workShift: { select: { name: true; startTime: true } } };
}>;

/** Tanpa aturan tenant: perilaku lama, tanpa query tambahan. */
function defaultContext(): WeeklyPayrollContext {
    return {
        policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
        lateGraceMinutes: 0,
        today: todayWibDate(),
    };
}

const FALLBACK_STANDARD_DAY_HOURS = 8;

/** Tarif lembur per jam record: snapshot, atau bawaan bila snapshot kosong (sama dengan absensi). */
function overtimeRateOf(r: AttendanceWithShift): number {
    const snapshot = toNum(r.overtimeRateSnapshot);
    if (snapshot > 0) return snapshot;
    const standardDayHours = toNum(r.standardDayHours);
    return defaultOvertimeHourlyRate(
        toNum(r.dailyRateSnapshot),
        standardDayHours > 0 ? standardDayHours : FALLBACK_STANDARD_DAY_HOURS,
    );
}

/**
 * Jam dan upah lembur absensi setelah aturan toleransi/datang awal tenant.
 * Dihitung sekali per record, lalu dipakai AUTO, NONE, dan batas MANUAL.
 */
function adjustedOvertimeOf(
    r: AttendanceWithShift,
    rule: OvertimeRule,
): AdjustedOvertime {
    return applyOvertimeRule(
        {
            overtimeHours: toNum(r.overtimeHours),
            overtimeEarnings: toNum(r.overtimeEarnings),
            clockInAt: r.clockInAt,
            workDate: r.workDate,
            shiftStartTime: r.workShift.startTime,
            isOvertimeShift: r.isOvertimeShift,
        },
        rule,
    );
}

function toAllocationRecord(
    r: AttendanceWithShift,
    adjusted: AdjustedOvertime,
): OvertimeAllocationRecord {
    return {
        dateKey: dateKeyFromWorkDate(r.workDate),
        isOvertimeShift: r.isOvertimeShift,
        clockInAt: r.clockInAt,
        overtimeHours: adjusted.overtimeHours,
        overtimeEarnings: adjusted.overtimeEarnings,
        isPresent: r.status === 'PRESENT',
        overtimeRate: overtimeRateOf(r),
    };
}

/** Jam dan upah lembur menurut aturan: AUTO/NONE dari record, MANUAL dari alokasi. */
function resolveRecordOvertime(
    adjusted: AdjustedOvertime,
    rule: WeeklyPayrollPolicy['overtime'],
    manualPay: ManualOvertimePay,
): ManualOvertimePay {
    if (rule.source === 'MANUAL') return manualPay;
    return {
        hours: adjusted.overtimeHours,
        earnings: resolveOvertimePay(adjusted.overtimeEarnings, rule),
    };
}

/** Upah satu record absensi setelah aturan upah harian, hari Minggu, dan lembur. */
function toPayrollRecord(
    r: AttendanceWithShift,
    rules: Pick<WeeklyPayrollPolicy, 'dailyWage' | 'overtime' | 'sundayWork'>,
    adjustedOvertime: AdjustedOvertime,
    manualPay: ManualOvertimePay = NO_OVERTIME_PAY,
): { record: PayrollRecord; isSundayDouble: boolean } {
    const actualHours = r.actualHours == null ? null : toNum(r.actualHours);
    const storedDaily = toNum(r.dailyEarnings);
    const storedOvertime = toNum(r.overtimeEarnings);
    const resolvedDaily = resolveDailyWage(
        {
            status: r.status,
            actualHours,
            plannedHours: toNum(r.plannedHours),
            standardDayHours: toNum(r.standardDayHours),
            dailyRate: toNum(r.dailyRateSnapshot),
            storedDailyEarnings: storedDaily,
            isOvertimeShift: r.isOvertimeShift,
        },
        rules.dailyWage,
    );
    const { dailyEarnings, isSundayDouble } = applySundayWork(
        {
            dateKey: dateKeyFromWorkDate(r.workDate),
            status: r.status,
            dailyEarnings: resolvedDaily,
        },
        rules.sundayWork,
    );
    const overtime = resolveRecordOvertime(
        adjustedOvertime,
        rules.overtime,
        manualPay,
    );
    const overtimeEarnings = overtime.earnings;
    const isStoredPay =
        dailyEarnings === storedDaily && overtimeEarnings === storedOvertime;

    const record = {
        date: r.workDate,
        shiftName: r.workShift.name,
        status: r.status,
        actualHours,
        overtimeHours: overtime.hours,
        dailyEarnings,
        overtimeEarnings,
        totalEarnings: isStoredPay
            ? toNum(r.totalEarnings)
            : round2(dailyEarnings + overtimeEarnings),
    };
    return { record, isSundayDouble };
}

function toDayRecord(
    r: AttendanceWithShift,
    { record, isSundayDouble }: ReturnType<typeof toPayrollRecord>,
    isPiece: boolean,
): WeeklyDayRecordInput {
    return {
        workDate: r.workDate,
        status: r.status,
        clockInAt: r.clockInAt,
        isOvertimeShift: r.isOvertimeShift,
        shiftStartTime: r.workShift.startTime,
        actualHours: record.actualHours,
        // Borongan dibayar per kg: uang absensi tidak ikut dibayar.
        dailyWage: isPiece ? 0 : record.dailyEarnings,
        isSundayDouble: !isPiece && isSundayDouble,
        overtimePay: isPiece ? 0 : record.overtimeEarnings,
    };
}

/** Batas minggu gajian dan data pendukung (izin, premi, kasbon) untuk karyawan yang diminta. */
async function loadWeek(
    db: PrismaClient,
    dateInWeek: Date,
    context: WeeklyPayrollContext,
    employeeIds: readonly string[],
): Promise<{ weekStart: Date; weekEnd: Date; options: WeeklyPayrollOptions }> {
    const { weekStart, weekEnd } = payWeekFor(dateInWeek, context.policy);
    const sources = await loadWeeklyPayrollSources(
        db,
        employeeIds,
        weekStart,
        weekEnd,
        context.policy,
    );
    return { weekStart, weekEnd, options: { context, sources } };
}

async function listActiveEmployeeIds(db: PrismaClient): Promise<string[]> {
    const employees = await db.employee.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true },
        orderBy: { code: 'asc' },
    });
    return employees.map((e) => e.id);
}

export const PayrollService = {
    /**
     * Gaji mingguan untuk rentang minggu yang ditentukan pemanggil.
     * Tanpa `options` memakai aturan bawaan (perilaku lama, tanpa query tambahan).
     * Layar dan ekspor memakai `getWeeklyPayrollByDate` / `getAllWeeklyPayrollByDate`
     * supaya aturan gaji mingguan tenant ikut berlaku.
     */
    async getWeeklyPayroll(
        db: PrismaClient,
        employeeId: string,
        weekStart: Date,
        weekEnd: Date,
        options?: WeeklyPayrollOptions,
    ): Promise<WeeklyPayroll> {
        const context = options?.context ?? defaultContext();
        const sources = options?.sources ?? EMPTY_WEEKLY_PAYROLL_SOURCES;

        const employee = await db.employee.findUnique({
            where: { id: employeeId },
            select: {
                id: true,
                name: true,
                code: true,
                payType: true,
                joinDate: true,
                bpjsParticipant: true,
                bpjsEmployeeDeduction: true,
            },
        });
        if (!employee) throw new NotFoundError('Karyawan tidak ditemukan');

        const isPiece = employee.payType === EmployeePayType.PIECE;
        // Aturan upah harian & lembur hanya untuk karyawan harian: borongan dibayar
        // per kg, bulanan lewat slip bulanan.
        const wageRules =
            employee.payType === EmployeePayType.DAILY
                ? context.policy
                : DEFAULT_WEEKLY_PAYROLL_POLICY;

        const attendance = await db.attendanceRecord.findMany({
            where: {
                employeeId,
                workDate: { gte: weekStart, lte: weekEnd },
            },
            include: {
                workShift: { select: { name: true, startTime: true } },
            },
            orderBy: { workDate: 'asc' },
        });

        let totalActualHours = 0;
        let totalOvertimeHours = 0;
        let totalDailyEarnings = 0;
        let totalOvertimeEarnings = 0;
        const attendedDates = new Set<string>();

        const adjustedOvertime = attendance.map((r) =>
            adjustedOvertimeOf(r, wageRules.overtime),
        );
        const manualOvertime =
            wageRules.overtime.source === 'MANUAL'
                ? allocateManualOvertime(
                      attendance.map((r, index) =>
                          toAllocationRecord(r, adjustedOvertime[index]),
                      ),
                      sources.approvedOvertimeByEmployee.get(employee.id) ??
                          new Map<string, number>(),
                      wageRules.overtime.manualBasis,
                  )
                : [];

        const computed = attendance.map((r, index) => {
            const resolved = toPayrollRecord(
                r,
                wageRules,
                adjustedOvertime[index],
                manualOvertime[index],
            );
            const { record } = resolved;

            if (r.status === 'PRESENT') {
                attendedDates.add(dateKeyFromWorkDate(r.workDate));
            }
            if (record.actualHours != null)
                totalActualHours += record.actualHours;
            totalOvertimeHours += record.overtimeHours;
            totalDailyEarnings += record.dailyEarnings;
            totalOvertimeEarnings += record.overtimeEarnings;

            return { record, dayRecord: toDayRecord(r, resolved, isPiece) };
        });
        const records: PayrollRecord[] = computed.map((c) => c.record);

        let totalPieceEarnings = 0;
        let totalKgPaid = 0;
        let totalKgUnpaid = 0;
        const pieceLines: PiecePayrollLine[] = [];
        const exceptions: PiecePayrollLine[] = [];

        if (employee.payType === 'PIECE') {
            // Extend query ±1 day to catch WIB midnight edge cases; gate by WIB date below.
            const { from, to } = weekQueryRange(weekStart, weekEnd);
            const executions = await db.productionExecution.findMany({
                where: {
                    operatorId: employeeId,
                    status: { not: 'VOIDED' },
                    startTime: { gte: from, lte: to },
                },
                select: {
                    id: true,
                    startTime: true,
                    quantityProduced: true,
                    pieceRateSnapshot: true,
                    pieceEarnings: true,
                    pieceMachineType: true,
                },
                orderBy: { startTime: 'asc' },
            });

            // Week bounds are UTC calendar dates of the pay week; do not shift by WIB offset.
            const weekStartKey = weekStart.toISOString().slice(0, 10);
            const weekEndKey = weekEnd.toISOString().slice(0, 10);

            // Aturan HRD: borongan bertarif boleh dibayar walau tidak ada absensi hadir.
            const isPayableWithoutAttendance =
                !context.policy.pieceWork.requireAttendance;

            for (const ex of executions) {
                const dateKey = wibDateStringFrom(ex.startTime);
                // Gate: only count executions whose WIB date falls within the actual week
                if (dateKey < weekStartKey || dateKey > weekEndKey) continue;

                const qty = toNum(ex.quantityProduced);
                const rate =
                    ex.pieceRateSnapshot == null
                        ? null
                        : toNum(ex.pieceRateSnapshot);
                const earnings =
                    ex.pieceEarnings == null ? null : toNum(ex.pieceEarnings);
                const hasAttendance =
                    attendedDates.has(dateKey) || isPayableWithoutAttendance;
                const hasRate = rate != null && rate > 0 && earnings != null;

                const line: PiecePayrollLine = {
                    executionId: ex.id,
                    date: new Date(dateKey + 'T00:00:00.000Z'),
                    machineType: ex.pieceMachineType,
                    quantityKg: qty,
                    ratePerKg: rate,
                    pieceEarnings: earnings,
                    paid: false,
                };

                if (!hasAttendance) {
                    line.reason = 'NO_ATTENDANCE';
                    totalKgUnpaid += qty;
                    exceptions.push(line);
                    pieceLines.push(line);
                    continue;
                }
                if (!hasRate) {
                    line.reason = 'RATE_MISSING';
                    totalKgUnpaid += qty;
                    exceptions.push(line);
                    pieceLines.push(line);
                    continue;
                }

                line.paid = true;
                totalPieceEarnings += earnings!;
                totalKgPaid += qty;
                pieceLines.push(line);
            }

            // PIECE: attendance money must not pay (already zeroed at source, but force)
            totalDailyEarnings = 0;
            totalOvertimeEarnings = 0;
        }

        const days = buildWeeklyDays({
            weekStart,
            weekEnd,
            today: context.today,
            joinDate: joinDateToWibDate(employee.joinDate),
            records: computed.map((c) => c.dayRecord),
            leaves: sources.leavesByEmployee.get(employee.id) ?? [],
            pieceLines: pieceLines
                .filter((line) => line.paid)
                .map((line) => ({
                    date: dateKeyFromWorkDate(line.date),
                    earnings: line.pieceEarnings ?? 0,
                    quantityKg: line.quantityKg,
                    ratePerKg: line.ratePerKg ?? 0,
                })),
            lateGraceMinutes: context.lateGraceMinutes,
            isPiece,
            isDaily: employee.payType === EmployeePayType.DAILY,
            holidays: sources.holidaysByEmployee.get(employee.id) ?? [],
        });
        // Libur dibayar tidak punya record absensi: ditambahkan dari baris hari.
        const totalHolidayPay = days.reduce((sum, d) => sum + d.holidayPay, 0);
        totalDailyEarnings += totalHolidayPay;
        const totalEarnings = isPiece
            ? totalPieceEarnings
            : totalDailyEarnings + totalOvertimeEarnings;
        // Record alpa di tanggal libur perusahaan bukan alpa.
        const holidayDates = new Set(
            days.filter((d) => d.status === 'HOLIDAY').map((d) => d.date),
        );
        const daysAbsent = attendance.filter(
            (r) =>
                r.status === 'ABSENT' &&
                !holidayDates.has(dateKeyFromWorkDate(r.workDate)),
        ).length;
        // Premi hadir, pembulatan, dan BPJS mengikuti aturan tenant. Aturan bawaan =
        // hitungan lama: BPJS penuh di minggu yang memuat akhir bulan, hanya untuk
        // DAILY/PIECE; MONTHLY lewat slip bulanan.
        const loans =
            employee.payType === 'MONTHLY'
                ? []
                : (sources.loansByEmployee.get(employee.id) ?? []);
        const settlement = settleWeeklyPay({
            policy: context.policy,
            payType: employee.payType,
            workEarnings: totalEarnings,
            days,
            bonusRecipient: sources.bonusByEmployee.get(employee.id) ?? null,
            isBpjsParticipant: employee.bpjsParticipant,
            monthlyBpjsDeduction: toNum(employee.bpjsEmployeeDeduction),
            loanDeduction: totalDeducted(loans),
            weekStart,
            weekEnd,
        });
        const incompleteDates = collectIncompleteDates(
            employee.payType,
            attendance,
        );

        return {
            employeeId: employee.id,
            employeeName: employee.name,
            employeeCode: employee.code,
            payType: employee.payType,
            weekStart,
            weekEnd,
            // Dua shift di tanggal yang sama tetap satu hari kerja.
            daysWorked: attendedDates.size,
            daysAbsent,
            totalActualHours: Math.round(totalActualHours * 100) / 100,
            totalOvertimeHours: Math.round(totalOvertimeHours * 100) / 100,
            totalDailyEarnings: Math.round(totalDailyEarnings * 100) / 100,
            totalHolidayPay: round2(totalHolidayPay),
            totalOvertimeEarnings:
                Math.round(totalOvertimeEarnings * 100) / 100,
            totalPieceEarnings: Math.round(totalPieceEarnings * 100) / 100,
            totalKgPaid: Math.round(totalKgPaid * 100) / 100,
            totalKgUnpaid: Math.round(totalKgUnpaid * 100) / 100,
            totalEarnings: Math.round(totalEarnings * 100) / 100,
            attendanceBonus: settlement.attendanceBonus,
            attendanceBonusStatus: settlement.attendanceBonusStatus,
            grossPay: settlement.grossPay,
            roundingAdjustment: settlement.roundingAdjustment,
            bpjsDeduction: settlement.bpjsDeduction,
            isBpjsWeek: settlement.isBpjsWeek,
            loanDeduction: settlement.loanDeduction,
            netPay: settlement.netPay,
            loans,
            days,
            records,
            pieceLines,
            exceptions,
            incompleteDays: incompleteDates.length,
            incompleteDates,
        };
    },

    /**
     * Semua karyawan aktif untuk rentang minggu eksplisit, dengan aturan bawaan.
     * Tidak membaca aturan gaji mingguan tenant: layar dan ekspor memakai
     * `getAllWeeklyPayrollByDate`. Dipertahankan sebagai pembanding hitungan lama.
     */
    async getWeeklyPayrollForAll(
        db: PrismaClient,
        weekStart: Date,
        weekEnd: Date,
    ): Promise<WeeklyPayroll[]> {
        const employeeIds = await listActiveEmployeeIds(db);

        return Promise.all(
            employeeIds.map((id) =>
                this.getWeeklyPayroll(db, id, weekStart, weekEnd),
            ),
        );
    },

    /**
     * Gaji mingguan satu karyawan menurut aturan tenant, untuk minggu gajian yang
     * memuat `dateInWeek` (tanggal kalender WIB pada tengah malam UTC).
     */
    async getWeeklyPayrollByDate(
        db: PrismaClient,
        employeeId: string,
        dateInWeek: Date,
    ): Promise<WeeklyPayroll> {
        const context = await loadWeeklyPayrollContext(db);
        const { weekStart, weekEnd, options } = await loadWeek(
            db,
            dateInWeek,
            context,
            [employeeId],
        );
        return this.getWeeklyPayroll(
            db,
            employeeId,
            weekStart,
            weekEnd,
            options,
        );
    },

    /**
     * Rekap minggu gajian untuk satu karyawan saja (slip perorangan): bentuknya sama
     * dengan `getAllWeeklyPayrollByDate` tanpa menghitung karyawan lain. Karyawan
     * yang tidak dikenal menghasilkan `rows` kosong, bukan error. Status karyawan
     * tidak disaring: yang baru dinonaktifkan tetap bisa dicetak slip minggu terakhirnya.
     */
    async getWeeklyPayrollWeekForEmployee(
        db: PrismaClient,
        employeeId: string,
        dateInWeek: Date,
    ): Promise<WeeklyPayrollWeek> {
        const context = await loadWeeklyPayrollContext(db);
        const { weekStart, weekEnd, options } = await loadWeek(
            db,
            dateInWeek,
            context,
            [employeeId],
        );
        const week = { weekStart, weekEnd, policy: context.policy };
        try {
            const row = await this.getWeeklyPayroll(
                db,
                employeeId,
                weekStart,
                weekEnd,
                options,
            );
            return { ...week, rows: [row] };
        } catch (error) {
            if (error instanceof NotFoundError) return { ...week, rows: [] };
            throw error;
        }
    },

    /** Semua karyawan aktif menurut aturan tenant; aturan dan izin dimuat sekali. */
    async getAllWeeklyPayrollByDate(
        db: PrismaClient,
        dateInWeek: Date,
    ): Promise<WeeklyPayrollWeek> {
        const [context, employeeIds] = await Promise.all([
            loadWeeklyPayrollContext(db),
            listActiveEmployeeIds(db),
        ]);
        const { weekStart, weekEnd, options } = await loadWeek(
            db,
            dateInWeek,
            context,
            employeeIds,
        );
        const rows = await Promise.all(
            employeeIds.map((id) =>
                this.getWeeklyPayroll(db, id, weekStart, weekEnd, options),
            ),
        );

        return { weekStart, weekEnd, policy: context.policy, rows };
    },
};
