import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    WEEKLY_PAYROLL_POLICY_KEY,
    type WeeklyPayrollPolicy,
} from '../weekly-payroll-policy';
import {
    replaceAttendanceBonusRecipients,
    saveWeeklyPayrollPolicy,
} from '../weekly-payroll-policy-writer';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const tx = {
    appSetting: { findUnique: vi.fn(), upsert: vi.fn() },
    employee: { findMany: vi.fn() },
    employeeAttendanceBonus: {
        findMany: vi.fn(),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        updateMany: vi.fn(),
    },
};
const db = {
    $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
};
const client = db as never;

const nextPolicy: WeeklyPayrollPolicy = {
    ...DEFAULT_WEEKLY_PAYROLL_POLICY,
    weekStartDay: 5,
    attendanceBonus: {
        enabled: true,
        defaultAmount: 50000,
        minDaysPresent: 6,
        leaveRule: 'PAID_LEAVE_COUNTS',
        lateForfeits: false,
        holidayCountsAsPresent: false,
    },
    rounding: { unit: 1000, direction: 'NEAREST' },
};

beforeEach(() => {
    vi.clearAllMocks();
    tx.appSetting.findUnique.mockResolvedValue(null);
    tx.employee.findMany.mockResolvedValue([]);
    tx.employeeAttendanceBonus.findMany.mockResolvedValue([]);
});

describe('saveWeeklyPayrollPolicy', () => {
    it('rejects invalid rules without opening a transaction', async () => {
        await expect(
            saveWeeklyPayrollPolicy(
                client,
                { ...nextPolicy, weekStartDay: 9 },
                'user-1',
            ),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            saveWeeklyPayrollPolicy(client, null, 'user-1'),
        ).rejects.toBeInstanceOf(ValidationError);

        expect(db.$transaction).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('names the offending field in the validation details', async () => {
        const error = await saveWeeklyPayrollPolicy(
            client,
            { ...nextPolicy, rounding: { unit: 250, direction: 'UP' } },
            'user-1',
        ).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).details).toMatchObject({
            issues: [expect.objectContaining({ path: 'rounding.unit' })],
        });
    });

    it('stores the rules and writes the audit entry in the same transaction', async () => {
        const saved = await saveWeeklyPayrollPolicy(client, nextPolicy, 'user-1');

        expect(saved).toEqual(nextPolicy);
        expect(tx.appSetting.upsert).toHaveBeenCalledWith({
            where: { key: WEEKLY_PAYROLL_POLICY_KEY },
            create: {
                key: WEEKLY_PAYROLL_POLICY_KEY,
                value: JSON.stringify(nextPolicy),
                updatedBy: 'user-1',
            },
            update: { value: JSON.stringify(nextPolicy), updatedBy: 'user-1' },
        });
        expect(logActivity).toHaveBeenCalledTimes(1);
        expect(vi.mocked(logActivity).mock.calls[0][0]).toMatchObject({
            userId: 'user-1',
            action: 'WEEKLY_PAYROLL_RULES_UPDATED',
            entityType: 'AppSetting',
            entityId: WEEKLY_PAYROLL_POLICY_KEY,
            changes: { before: DEFAULT_WEEKLY_PAYROLL_POLICY, after: nextPolicy },
            tx,
        });
    });

    it('records the previously stored rules as "before"', async () => {
        tx.appSetting.findUnique.mockResolvedValue({
            value: JSON.stringify(nextPolicy),
        });

        await saveWeeklyPayrollPolicy(
            client,
            DEFAULT_WEEKLY_PAYROLL_POLICY,
            'user-1',
        );

        expect(vi.mocked(logActivity).mock.calls[0][0].changes).toEqual({
            before: nextPolicy,
            after: DEFAULT_WEEKLY_PAYROLL_POLICY,
        });
    });

    it('stores only the known fields', async () => {
        await saveWeeklyPayrollPolicy(
            client,
            { ...nextPolicy, injected: '<script>' },
            'user-1',
        );

        const stored = tx.appSetting.upsert.mock.calls[0][0].create.value;
        expect(JSON.parse(stored)).toEqual(nextPolicy);
    });

    it('rolls back (propagates) when the audit entry cannot be written', async () => {
        vi.mocked(logActivity).mockRejectedValueOnce(new Error('audit down'));

        await expect(
            saveWeeklyPayrollPolicy(client, nextPolicy, 'user-1'),
        ).rejects.toThrow('audit down');
    });
});

describe('replaceAttendanceBonusRecipients', () => {
    const bonus = tx.employeeAttendanceBonus;
    const daily = (id: string) => ({
        id,
        name: 'Nama ' + id,
        payType: 'DAILY',
        status: 'ACTIVE',
    });
    const replace = (
        recipients: { employeeId: string; amount: number | null }[],
    ) => replaceAttendanceBonusRecipients(client, { recipients }, 'user-1');
    const expectNothingWritten = () => {
        expect(bonus.deleteMany).not.toHaveBeenCalled();
        expect(bonus.createMany).not.toHaveBeenCalled();
        expect(bonus.updateMany).not.toHaveBeenCalled();
    };

    it.each([
        [
            'a duplicate employee',
            [
                { employeeId: 'a', amount: null },
                { employeeId: 'a', amount: 1000 },
            ],
        ],
        ['a zero amount', [{ employeeId: 'a', amount: 0 }]],
        ['a fractional amount', [{ employeeId: 'a', amount: 1000.5 }]],
        ['an amount above the cap', [{ employeeId: 'a', amount: 10_000_001 }]],
        ['an empty employee id', [{ employeeId: '', amount: null }]],
    ])('rejects %s', async (_label, recipients) => {
        await expect(replace(recipients)).rejects.toBeInstanceOf(
            ValidationError,
        );
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an employee that does not exist', async () => {
        tx.employee.findMany.mockResolvedValue([daily('a')]);

        await expect(
            replace([
                { employeeId: 'a', amount: null },
                { employeeId: 'ghost', amount: null },
            ]),
        ).rejects.toBeInstanceOf(ValidationError);
        expectNothingWritten();
    });

    it('rejects a monthly employee and names them', async () => {
        tx.employee.findMany.mockResolvedValue([
            daily('a'),
            { id: 'm', name: 'Sari', payType: 'MONTHLY', status: 'ACTIVE' },
        ]);

        const error = await replace([
            { employeeId: 'a', amount: null },
            { employeeId: 'm', amount: null },
        ]).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BusinessRuleError);
        expect((error as Error).message).toContain('Sari');
        expectNothingWritten();
    });

    it('rejects an inactive employee and names them', async () => {
        tx.employee.findMany.mockResolvedValue([
            daily('a'),
            { id: 'x', name: 'Tono', payType: 'DAILY', status: 'INACTIVE' },
        ]);

        const error = await replace([
            { employeeId: 'a', amount: null },
            { employeeId: 'x', amount: null },
        ]).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BusinessRuleError);
        expect((error as Error).message).toContain('Tono');
        expectNothingWritten();
    });

    it('replaces only the recipients HR can see, so hidden ones are not dropped', async () => {
        tx.employee.findMany.mockResolvedValue([daily('a')]);

        await replace([{ employeeId: 'a', amount: null }]);

        // Penerima yang nonaktif atau pindah ke bulanan tidak ikut dibaca,
        // jadi tidak pernah masuk daftar "dihapus".
        expect(bonus.findMany).toHaveBeenCalledWith({
            where: {
                employee: {
                    status: 'ACTIVE',
                    payType: { in: ['DAILY', 'PIECE'] },
                },
            },
            select: { employeeId: true, amount: true },
        });
    });

    it('writes only what changed, in bulk, and audits the difference', async () => {
        tx.employee.findMany.mockResolvedValue(
            ['a', 'b', 'd', 'e', 'f'].map(daily),
        );
        bonus.findMany.mockResolvedValue([
            { employeeId: 'a', amount: null },
            { employeeId: 'b', amount: { toNumber: () => 50000 } },
            { employeeId: 'c', amount: 60000 },
            { employeeId: 'e', amount: null },
        ]);

        const result = await replace([
            { employeeId: 'a', amount: null },
            { employeeId: 'b', amount: 75000 },
            { employeeId: 'd', amount: null },
            { employeeId: 'e', amount: 75000 },
            { employeeId: 'f', amount: 20000 },
        ]);

        expect(result).toEqual({ total: 5, added: 2, removed: 1, changed: 2 });
        expect(bonus.deleteMany).toHaveBeenCalledWith({
            where: { employeeId: { in: ['c'] } },
        });
        expect(bonus.createMany).toHaveBeenCalledTimes(1);
        expect(bonus.createMany).toHaveBeenCalledWith({
            data: [
                { employeeId: 'd', amount: null, updatedById: 'user-1' },
                { employeeId: 'f', amount: 20000, updatedById: 'user-1' },
            ],
        });
        expect(bonus.updateMany).toHaveBeenCalledTimes(1);
        expect(bonus.updateMany).toHaveBeenCalledWith({
            where: { employeeId: { in: ['b', 'e'] } },
            data: { amount: 75000, updatedById: 'user-1' },
        });
        expect(vi.mocked(logActivity).mock.calls[0][0]).toMatchObject({
            userId: 'user-1',
            action: 'ATTENDANCE_BONUS_RECIPIENTS_UPDATED',
            entityType: 'EmployeeAttendanceBonus',
            changes: {
                added: [
                    { employeeId: 'd', amount: null },
                    { employeeId: 'f', amount: 20000 },
                ],
                removed: [{ employeeId: 'c', amount: 60000 }],
                changed: [
                    { employeeId: 'b', from: 50000, to: 75000 },
                    { employeeId: 'e', from: null, to: 75000 },
                ],
            },
            tx,
        });
    });

    it('updates amounts with one query per new amount', async () => {
        tx.employee.findMany.mockResolvedValue(['a', 'b'].map(daily));
        bonus.findMany.mockResolvedValue([
            { employeeId: 'a', amount: 10000 },
            { employeeId: 'b', amount: 10000 },
        ]);

        await replace([
            { employeeId: 'a', amount: null },
            { employeeId: 'b', amount: 30000 },
        ]);

        expect(bonus.updateMany.mock.calls.map(([args]) => args)).toEqual([
            {
                where: { employeeId: { in: ['a'] } },
                data: { amount: null, updatedById: 'user-1' },
            },
            {
                where: { employeeId: { in: ['b'] } },
                data: { amount: 30000, updatedById: 'user-1' },
            },
        ]);
        expect(bonus.createMany).not.toHaveBeenCalled();
    });

    it('does nothing when the list is unchanged', async () => {
        tx.employee.findMany.mockResolvedValue([daily('a')]);
        bonus.findMany.mockResolvedValue([{ employeeId: 'a', amount: 50000 }]);

        const result = await replace([{ employeeId: 'a', amount: 50000 }]);

        expect(result).toEqual({ total: 1, added: 0, removed: 0, changed: 0 });
        expectNothingWritten();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('removes every visible recipient when the list is empty', async () => {
        bonus.findMany.mockResolvedValue([
            { employeeId: 'a', amount: null },
            { employeeId: 'b', amount: 50000 },
        ]);

        const result = await replace([]);

        expect(result).toEqual({ total: 0, added: 0, removed: 2, changed: 0 });
        expect(tx.employee.findMany).not.toHaveBeenCalled();
        expect(bonus.deleteMany).toHaveBeenCalledWith({
            where: { employeeId: { in: ['a', 'b'] } },
        });
    });
});

describe('saveWeeklyPayrollPolicy — cut off khusus', () => {
    const cutoff = (cutoffDate: string) => ({
        cutoffDate,
        minDaysPresent: 5,
        nextMinDaysPresent: null,
        bpjs: 'THIS_PERIOD' as const,
    });
    const save = (policy: unknown) =>
        saveWeeklyPayrollPolicy(client, policy, 'user-1');

    it('saves a valid cut-off and audits it', async () => {
        const policy = { ...nextPolicy, cutoffs: [cutoff('2026-12-29')] };

        await expect(save(policy)).resolves.toEqual(policy);
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                details: expect.stringContaining('Cut off khusus: 29 Des 2026'),
                changes: expect.objectContaining({ after: policy }),
            }),
        );
    });

    it.each([
        ['the regular cut-off day', ['2026-12-31']],
        ['two cut-offs in one week', ['2026-12-28', '2026-12-29']],
    ])('rejects %s', async (_name, dates) => {
        await expect(
            save({ ...nextPolicy, cutoffs: dates.map(cutoff) }),
        ).rejects.toBeInstanceOf(BusinessRuleError);
        expect(tx.appSetting.upsert).not.toHaveBeenCalled();
    });

    it('rejects a duplicate date and a form without the cut-off list', async () => {
        const { cutoffs: _omitted, ...stale } = nextPolicy;
        await expect(
            save({
                ...nextPolicy,
                cutoffs: [cutoff('2026-12-29'), cutoff('2026-12-29')],
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(save(stale)).rejects.toBeInstanceOf(ValidationError);
    });

    it('keeps saved cut-offs when the first day of the week changes', async () => {
        const cutoffs = [cutoff('2026-12-29')];
        tx.appSetting.findUnique.mockResolvedValue({
            value: JSON.stringify({ ...nextPolicy, cutoffs }),
        });

        // Rabu–Selasa: 29 Des (Selasa) menjadi cut off biasa.
        await expect(
            save({ ...nextPolicy, weekStartDay: 3, cutoffs }),
        ).resolves.toMatchObject({ weekStartDay: 3, cutoffs });
    });
});
