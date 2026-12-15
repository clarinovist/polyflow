'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { PayrollService } from '@/services/hrd/payroll-service';
import { resolveDateInWeek } from '@/services/hrd/week-range';
import {
    safeAction,
    BusinessRuleError,
    isNextControlFlowError,
} from '@/lib/errors/errors';
import { logger } from '@/lib/config/logger';
import { requireHrdFinance } from '@/lib/auth/hrd-access';
import { todayWibDateString } from '@/services/hrd/shift-window';

export const getEmployeeWeeklyPayroll = withTenant(
    async function getEmployeeWeeklyPayroll(
        employeeId: string,
        dateInWeek?: Date,
    ) {
        return safeAction(async () => {
            try {
                await requireHrdFinance();
                // Minggu gajian dan aturan hitungnya mengikuti aturan tenant.
                return await PayrollService.getWeeklyPayrollByDate(
                    prisma,
                    employeeId,
                    resolveDateInWeek(dateInWeek, todayWibDateString()),
                );
            } catch (error) {
                // Redirect ke /login (sesi habis) bukan kegagalan, lempar ulang.
                if (isNextControlFlowError(error)) throw error;
                logger.error('Failed to get weekly payroll', {
                    error,
                    employeeId,
                    module: 'PayrollActions',
                });
                if (error instanceof BusinessRuleError) throw error;
                throw new BusinessRuleError(
                    'Gagal memuat perhitungan gaji mingguan',
                );
            }
        });
    },
);

/** Rekap minggu gajian untuk satu karyawan saja (slip perorangan), tanpa menghitung karyawan lain. */
export const getEmployeeWeeklyPayrollWeek = withTenant(
    async function getEmployeeWeeklyPayrollWeek(
        employeeId: string,
        dateInWeek?: string,
    ) {
        return safeAction(async () => {
            try {
                await requireHrdFinance();
                return await PayrollService.getWeeklyPayrollWeekForEmployee(
                    prisma,
                    employeeId,
                    resolveDateInWeek(dateInWeek, todayWibDateString()),
                );
            } catch (error) {
                // Redirect ke /login (sesi habis) bukan kegagalan, lempar ulang.
                if (isNextControlFlowError(error)) throw error;
                logger.error('Failed to get weekly payroll week for employee', {
                    error,
                    employeeId,
                    module: 'PayrollActions',
                });
                throw new BusinessRuleError('Gagal memuat slip gaji mingguan');
            }
        });
    },
);

export const getAllWeeklyPayroll = withTenant(
    async function getAllWeeklyPayroll(dateInWeek?: string) {
        return safeAction(async () => {
            try {
                await requireHrdFinance();
                return await PayrollService.getAllWeeklyPayrollByDate(
                    prisma,
                    resolveDateInWeek(dateInWeek, todayWibDateString()),
                );
            } catch (error) {
                // Redirect ke /login (sesi habis) bukan kegagalan, lempar ulang.
                if (isNextControlFlowError(error)) throw error;
                logger.error('Failed to get all weekly payroll', {
                    error,
                    module: 'PayrollActions',
                });
                throw new BusinessRuleError('Gagal memuat rekap gaji mingguan');
            }
        });
    },
);
