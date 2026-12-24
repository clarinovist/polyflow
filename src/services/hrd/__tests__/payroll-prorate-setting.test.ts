import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/config/logger';
import { logActivity } from '@/lib/tools/audit';
import { ValidationError } from '@/lib/errors/errors';
import {
    PRORATE_NEW_EMPLOYEE_KEY,
    readProrateNewEmployee,
} from '../payroll-prorate-setting-reader';
import {
    PRORATE_NEW_EMPLOYEE_AUDIT_ACTION,
    saveProrateNewEmployee,
} from '../payroll-prorate-setting-writer';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({ logger: { warn: vi.fn() } }));

function makeDb(row: { value: string } | null) {
    const tx = {
        appSetting: {
            findUnique: vi.fn().mockResolvedValue(row),
            upsert: vi.fn().mockResolvedValue({}),
        },
    };
    const db = {
        $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
            fn(tx),
        ),
    };
    return { tx, db };
}

beforeEach(() => vi.clearAllMocks());

describe('readProrateNewEmployee', () => {
    it.each([
        [null, true],
        [{ value: 'true' }, true],
        [{ value: 'false' }, false],
    ])('row %o reads as %s without warning', async (row, expected) => {
        const { tx } = makeDb(row);

        await expect(readProrateNewEmployee(tx as any)).resolves.toBe(expected);
        expect(tx.appSetting.findUnique.mock.calls[0][0].where).toEqual({
            key: PRORATE_NEW_EMPLOYEE_KEY,
        });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it.each(['', 'FALSE', '0', 'rusak'])(
        'broken value "%s" falls back to active and is logged',
        async (value) => {
            const { tx } = makeDb({ value });

            await expect(readProrateNewEmployee(tx as any)).resolves.toBe(true);
            expect(logger.warn).toHaveBeenCalledTimes(1);
        },
    );
});

describe('saveProrateNewEmployee', () => {
    it('stores the value and audits inside the same transaction', async () => {
        const { db, tx } = makeDb({ value: 'true' });

        await expect(
            saveProrateNewEmployee(db as any, { isEnabled: false }, 'u1'),
        ).resolves.toBe(false);

        expect(tx.appSetting.upsert).toHaveBeenCalledWith({
            where: { key: PRORATE_NEW_EMPLOYEE_KEY },
            create: {
                key: PRORATE_NEW_EMPLOYEE_KEY,
                value: 'false',
                updatedBy: 'u1',
            },
            update: { value: 'false', updatedBy: 'u1' },
        });
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'u1',
                action: PRORATE_NEW_EMPLOYEE_AUDIT_ACTION,
                entityType: 'AppSetting',
                entityId: PRORATE_NEW_EMPLOYEE_KEY,
                changes: { before: true, after: false },
                tx,
            }),
        );
    });

    it('rejects the transaction when the audit fails', async () => {
        const { db } = makeDb(null);
        vi.mocked(logActivity).mockRejectedValueOnce(new Error('audit gagal'));

        await expect(
            saveProrateNewEmployee(db as any, { isEnabled: true }, 'u1'),
        ).rejects.toThrow('audit gagal');
    });

    it.each([null, {}, { isEnabled: 'false' }, { isEnabled: 1 }])(
        'rejects invalid input %o without writing',
        async (input) => {
            const { db } = makeDb(null);

            await expect(
                saveProrateNewEmployee(db as any, input, 'u1'),
            ).rejects.toBeInstanceOf(ValidationError);
            expect(db.$transaction).not.toHaveBeenCalled();
        },
    );
});
