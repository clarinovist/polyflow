import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/config/logger';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    WEEKLY_PAYROLL_POLICY_KEY,
    type WeeklyPayrollPolicy,
} from '../weekly-payroll-policy';
import {
    listAttendanceBonusCandidates,
    loadWeeklyPayrollContext,
    loadWeeklyPayrollSources,
    readWeeklyPayrollPolicy,
    readWeeklyPayrollSettings,
} from '../weekly-payroll-policy-reader';

vi.mock('@/lib/config/logger', () => ({
    logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const db = {
    employee: { findMany: vi.fn() },
    appSetting: { findMany: vi.fn(), findUnique: vi.fn() },
    leaveRequest: { findMany: vi.fn() },
    employeeLoan: { findMany: vi.fn() },
    employeeAttendanceBonus: { findMany: vi.fn() },
    companyHolidayEmployee: { findMany: vi.fn() },
    employeeSalaryHistory: { findMany: vi.fn() },
};
const client = db as never;

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const WEEK_START = utc('2026-12-14');
const WEEK_END = new Date('2026-12-20T23:59:59.999Z');

const customPolicy: WeeklyPayrollPolicy = {
    ...DEFAULT_WEEKLY_PAYROLL_POLICY,
    weekStartDay: 5,
    rounding: { unit: 1000, direction: 'UP' },
};
const bonusPolicy: WeeklyPayrollPolicy = {
    ...DEFAULT_WEEKLY_PAYROLL_POLICY,
    attendanceBonus: {
        ...DEFAULT_WEEKLY_PAYROLL_POLICY.attendanceBonus,
        enabled: true,
        defaultAmount: 50000,
    },
};

beforeEach(() => {
    vi.clearAllMocks();
    db.appSetting.findMany.mockResolvedValue([]);
    db.appSetting.findUnique.mockResolvedValue(null);
    db.leaveRequest.findMany.mockResolvedValue([]);
    db.employeeLoan.findMany.mockResolvedValue([]);
    db.employeeAttendanceBonus.findMany.mockResolvedValue([]);
    db.companyHolidayEmployee.findMany.mockResolvedValue([]);
    db.employeeSalaryHistory.findMany.mockResolvedValue([]);
});

describe('readWeeklyPayrollSettings', () => {
    it('returns the default rules and no late tolerance for a new tenant', async () => {
        expect(await readWeeklyPayrollSettings(client)).toEqual({
            policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
            invalidSections: [],
            lateGraceMinutes: 0,
        });
    });

    it('reports which stored sections could not be read', async () => {
        db.appSetting.findMany.mockResolvedValue([
            {
                key: WEEKLY_PAYROLL_POLICY_KEY,
                value: JSON.stringify({
                    ...customPolicy,
                    bpjs: { timing: 'SOMETHING_ELSE' },
                }),
            },
            { key: 'attendance.lateGraceMinutes', value: '10' },
        ]);

        const settings = await readWeeklyPayrollSettings(client);

        expect(settings.invalidSections).toEqual(['bpjs']);
        expect(settings.policy).toEqual({
            ...customPolicy,
            bpjs: DEFAULT_WEEKLY_PAYROLL_POLICY.bpjs,
        });
        expect(settings.lateGraceMinutes).toBe(10);
        expect(db.appSetting.findMany).toHaveBeenCalledTimes(1);
    });
});

describe('loadWeeklyPayrollContext', () => {
    it('returns the default rules when the tenant never saved any', async () => {
        const context = await loadWeeklyPayrollContext(
            client,
            new Date('2026-12-14T18:00:00.000Z'), // 15 Des 01.00 WIB
        );

        expect(context.policy).toEqual(DEFAULT_WEEKLY_PAYROLL_POLICY);
        expect(context.lateGraceMinutes).toBe(0);
        expect(context.today.toISOString()).toBe('2026-12-15T00:00:00.000Z');
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('reads the rules and the late grace minutes in a single query', async () => {
        db.appSetting.findMany.mockResolvedValue([
            { key: WEEKLY_PAYROLL_POLICY_KEY, value: JSON.stringify(customPolicy) },
            { key: 'attendance.lateGraceMinutes', value: '10' },
        ]);

        const context = await loadWeeklyPayrollContext(client);

        expect(context.policy).toEqual(customPolicy);
        expect(context.lateGraceMinutes).toBe(10);
        expect(db.appSetting.findMany).toHaveBeenCalledTimes(1);
        expect(db.appSetting.findMany.mock.calls[0][0].where).toEqual({
            key: {
                in: [WEEKLY_PAYROLL_POLICY_KEY, 'attendance.lateGraceMinutes'],
            },
        });
    });

    it('falls back per section and logs when a stored section is invalid', async () => {
        db.appSetting.findMany.mockResolvedValue([
            {
                key: WEEKLY_PAYROLL_POLICY_KEY,
                value: JSON.stringify({
                    weekStartDay: 5,
                    bpjs: { timing: 'SOMETHING_ELSE' },
                }),
            },
        ]);

        const context = await loadWeeklyPayrollContext(client);

        expect(context.policy.weekStartDay).toBe(5);
        expect(context.policy.bpjs).toEqual({ timing: 'MONTH_END_WEEK' });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(vi.mocked(logger.warn).mock.calls[0][1]).toMatchObject({
            invalidSections: ['bpjs'],
        });
    });
});

describe('readWeeklyPayrollPolicy', () => {
    it('returns the parsed rules together with the invalid sections', async () => {
        db.appSetting.findUnique.mockResolvedValue({ value: '{"rounding":7}' });

        const parsed = await readWeeklyPayrollPolicy(client);

        expect(parsed.policy).toEqual(DEFAULT_WEEKLY_PAYROLL_POLICY);
        expect(parsed.invalidSections).toEqual(['rounding']);
        expect(db.appSetting.findUnique.mock.calls[0][0].where).toEqual({
            key: WEEKLY_PAYROLL_POLICY_KEY,
        });
    });
});

describe('loadWeeklyPayrollSources', () => {
    it('groups approved leave overlapping the week by employee', async () => {
        db.leaveRequest.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                type: 'SICK',
                startDate: utc('2026-12-14'),
                endDate: utc('2026-12-15'),
            },
            {
                employeeId: 'emp-2',
                type: 'PERMISSION',
                startDate: utc('2026-12-16'),
                endDate: utc('2026-12-16'),
            },
            {
                employeeId: 'emp-1',
                type: 'ANNUAL',
                startDate: utc('2026-12-18'),
                endDate: utc('2026-12-18'),
            },
        ]);

        const sources = await loadWeeklyPayrollSources(
            client,
            ['emp-1', 'emp-2'],
            WEEK_START,
            WEEK_END,
            DEFAULT_WEEKLY_PAYROLL_POLICY,
        );

        expect(sources.leavesByEmployee.get('emp-1')).toHaveLength(2);
        expect(sources.leavesByEmployee.get('emp-2')).toEqual([
            {
                type: 'PERMISSION',
                startDate: utc('2026-12-16'),
                endDate: utc('2026-12-16'),
            },
        ]);
        expect(db.leaveRequest.findMany.mock.calls[0][0].where).toEqual({
            employeeId: { in: ['emp-1', 'emp-2'] },
            status: 'APPROVED',
            startDate: { lte: WEEK_END },
            endDate: { gte: WEEK_START },
        });
    });

    it('does not read the bonus recipients while the bonus is off', async () => {
        const sources = await loadWeeklyPayrollSources(
            client,
            ['emp-1'],
            WEEK_START,
            WEEK_END,
            DEFAULT_WEEKLY_PAYROLL_POLICY,
        );

        expect(db.employeeAttendanceBonus.findMany).not.toHaveBeenCalled();
        expect(sources.bonusByEmployee.size).toBe(0);
    });

    it('reads the bonus recipients once the bonus is on', async () => {
        db.employeeAttendanceBonus.findMany.mockResolvedValue([
            { employeeId: 'emp-1', amount: null },
            { employeeId: 'emp-2', amount: { toNumber: () => 75000 } },
            { employeeId: 'emp-3', amount: 60000 },
        ]);

        const sources = await loadWeeklyPayrollSources(
            client,
            ['emp-1', 'emp-2', 'emp-3'],
            WEEK_START,
            WEEK_END,
            bonusPolicy,
        );

        expect(sources.bonusByEmployee.get('emp-1')).toEqual({ amount: null });
        expect(sources.bonusByEmployee.get('emp-2')).toEqual({ amount: 75000 });
        expect(sources.bonusByEmployee.get('emp-3')).toEqual({ amount: 60000 });
        expect(sources.bonusByEmployee.get('emp-4')).toBeUndefined();
    });

    it('groups company holidays by employee, without a rate as 0', async () => {
        db.companyHolidayEmployee.findMany.mockResolvedValue([
            {
                employeeId: 'emp-1',
                date: utc('2026-12-15'),
                dailyRateSnapshot: null,
                holiday: { name: 'Libur bersama', isPaid: true },
            },
        ]);

        const sources = await loadWeeklyPayrollSources(
            client,
            ['emp-1'],
            WEEK_START,
            WEEK_END,
            DEFAULT_WEEKLY_PAYROLL_POLICY,
        );

        expect(sources.holidaysByEmployee.get('emp-1')).toEqual([
            {
                date: '2026-12-15',
                name: 'Libur bersama',
                isPaid: true,
                dailyRate: 0,
            },
        ]);
        expect(db.companyHolidayEmployee.findMany).toHaveBeenCalledWith({
            where: {
                employeeId: { in: ['emp-1'] },
                date: { gte: WEEK_START, lte: WEEK_END },
            },
            select: {
                employeeId: true,
                date: true,
                dailyRateSnapshot: true,
                holiday: { select: { name: true, isPaid: true } },
            },
        });
    });

    it('runs no query for an empty employee list', async () => {
        const sources = await loadWeeklyPayrollSources(
            client,
            [],
            WEEK_START,
            WEEK_END,
            bonusPolicy,
        );

        expect(db.leaveRequest.findMany).not.toHaveBeenCalled();
        expect(db.employeeAttendanceBonus.findMany).not.toHaveBeenCalled();
        expect(sources.leavesByEmployee.size).toBe(0);
    });
});

describe('listAttendanceBonusCandidates', () => {
    it('lists active daily and piece employees with their recipient state', async () => {
        db.employee.findMany.mockResolvedValue([
            { id: 'a', code: 'EMP-1', name: 'Ali', payType: 'DAILY', attendanceBonus: null },
            {
                id: 'b',
                code: 'EMP-2',
                name: 'Budi',
                payType: 'PIECE',
                attendanceBonus: { amount: null },
            },
            {
                id: 'c',
                code: 'EMP-3',
                name: 'Citra',
                payType: 'DAILY',
                attendanceBonus: { amount: { toNumber: () => 75000 } },
            },
        ]);

        const candidates = await listAttendanceBonusCandidates(client);

        expect(candidates).toEqual([
            { employeeId: 'a', code: 'EMP-1', name: 'Ali', payType: 'DAILY', isRecipient: false, amount: null },
            { employeeId: 'b', code: 'EMP-2', name: 'Budi', payType: 'PIECE', isRecipient: true, amount: null },
            { employeeId: 'c', code: 'EMP-3', name: 'Citra', payType: 'DAILY', isRecipient: true, amount: 75000 },
        ]);
        expect(db.employee.findMany.mock.calls[0][0].where).toEqual({
            status: 'ACTIVE',
            payType: { in: ['DAILY', 'PIECE'] },
        });
    });
});
