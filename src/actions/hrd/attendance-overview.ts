'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { safeAction, ValidationError } from '@/lib/errors/errors';
import { requireAttendanceOverviewAccess } from '@/lib/auth/hrd-access';
import { logger } from '@/lib/config/logger';
import { readAttendanceSettings } from '@/services/hrd/attendance-settings-reader';
import { getLateGraceMinutes } from '@/services/hrd/attendance-location';
import { buildAttendanceTrend } from '@/services/hrd/attendance-trend';
import {
    buildEmployeeAttendanceRates,
    isOverviewRangeDays,
    overviewDateRange,
    type EmployeeAttendanceRate,
} from '@/services/hrd/employee-attendance-rate';
import { todayWibDateString } from '@/services/hrd/shift-window';

export interface AttendanceOverviewDay {
    date: string;
    present: number;
    eligibleHeadcount: number | null;
    attendanceRate: number | null;
}

export interface AttendanceOverview {
    from: string;
    to: string;
    days: AttendanceOverviewDay[];
    averageRate: number | null;
    employees: EmployeeAttendanceRate[];
}

/**
 * Team trend (present vs active headcount) and per-employee attendance rate
 * for the HRD dashboard. Both use only currently ACTIVE employees so present
 * can never exceed the headcount it is compared with.
 */
export const getHrdAttendanceOverview = withTenant(
    async function getHrdAttendanceOverview(input: {
        days: number;
    }): Promise<ReturnType<typeof safeAction<AttendanceOverview>>> {
        return safeAction(async () => {
            try {
                await requireAttendanceOverviewAccess();
                if (!isOverviewRangeDays(input.days)) {
                    throw new ValidationError('Rentang hari tidak didukung');
                }
                const { from, to } = overviewDateRange(input.days, todayWibDateString());
                const fromDate = new Date(`${from}T00:00:00.000Z`);
                const toDate = new Date(`${to}T00:00:00.000Z`);

                const [employees, records, settings] = await Promise.all([
                    prisma.employee.findMany({
                        where: { status: 'ACTIVE' },
                        select: { id: true, name: true, code: true, joinDate: true },
                    }),
                    prisma.attendanceRecord.findMany({
                        where: { workDate: { gte: fromDate, lte: toDate } },
                        select: {
                            employeeId: true,
                            workDate: true,
                            status: true,
                            clockInAt: true,
                            workShift: { select: { startTime: true } },
                        },
                    }),
                    readAttendanceSettings(prisma),
                ]);

                const activeIds = new Set(employees.map((e) => e.id));
                const activeRecords = records.filter((r) => activeIds.has(r.employeeId));
                const graceMinutes = getLateGraceMinutes(settings);
                const trend = buildAttendanceTrend({
                    from,
                    to,
                    records: activeRecords,
                    eligible: employees,
                    graceMinutes,
                });

                return {
                    from,
                    to,
                    days: trend.days.map((day) => ({
                        date: day.date,
                        present: day.present,
                        eligibleHeadcount: day.eligibleHeadcount,
                        attendanceRate: day.attendanceRate,
                    })),
                    averageRate: trend.averageRate,
                    employees: buildEmployeeAttendanceRates({
                        from,
                        to,
                        records: activeRecords,
                        employees,
                        graceMinutes,
                    }),
                };
            } catch (error) {
                logger.error('Failed to get HRD attendance overview', {
                    error,
                    days: input.days,
                    module: 'AttendanceOverviewActions',
                });
                throw error;
            }
        });
    },
);