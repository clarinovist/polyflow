import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import {
    loadShiftRoster,
    MAX_SHIFT_ROSTER_EMPLOYEES,
    parseShiftRosterPeriod,
    previewShiftRoster,
    saveShiftRoster,
    SHIFT_ROSTER_AUDIT_ACTION,
} from '../shift-roster-service';

vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const tx = {
    workShift: { findMany: vi.fn() },
    employee: { findMany: vi.fn() },
    employeeShiftAssignment: {
        findMany: vi.fn(),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        updateMany: vi.fn(),
    },
};
const db = {
    $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
    workShift: { findMany: vi.fn() },
    employee: { findMany: vi.fn() },
    employeeShiftAssignment: { findMany: vi.fn() },
};
const client = db as never;

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const FROM = day('2026-12-21');
const TO = day('2026-12-27');

const SHIFTS = [
    { id: 's-pagi', name: 'Pagi', status: 'ACTIVE' },
    { id: 's-sore', name: 'Sore', status: 'ACTIVE' },
];
const EMPLOYEES = [
    { id: 'e-1', name: 'Ali', status: 'ACTIVE' },
    { id: 'e-2', name: 'Budi', status: 'ACTIVE' },
    { id: 'e-3', name: 'Citra', status: 'ACTIVE' },
];

const validInput = {
    from: '2026-12-21',
    to: '2026-12-27',
    groups: [
        { workShiftId: 's-pagi', employeeIds: ['e-1', 'e-2'] },
        { workShiftId: 's-sore', employeeIds: ['e-3'] },
    ],
};

const save = (input: unknown = validInput) =>
    saveShiftRoster(client, input, 'user-1');

beforeEach(() => {
    vi.clearAllMocks();
    tx.workShift.findMany.mockResolvedValue(SHIFTS);
    tx.employee.findMany.mockResolvedValue(EMPLOYEES);
    tx.employeeShiftAssignment.findMany.mockResolvedValue([]);
});

describe('parseShiftRosterPeriod', () => {
    it('returns UTC-midnight dates for a valid range', () => {
        expect(parseShiftRosterPeriod('2026-12-21', '2026-12-27')).toEqual({
            from: FROM,
            to: TO,
        });
    });

    it('accepts a one-day period and exactly 366 days', () => {
        expect(() => parseShiftRosterPeriod('2026-12-21', '2026-12-21')).not.toThrow();
        expect(() => parseShiftRosterPeriod('2026-01-01', '2027-01-01')).not.toThrow();
    });

    it.each([
        ['2026-02-30', '2026-03-05'],
        ['2026-12-21', 'besok'],
        ['', ''],
    ])('rejects the invalid date pair %s / %s', (from, to) => {
        expect(() => parseShiftRosterPeriod(from, to)).toThrow(
            'Tanggal jadwal shift tidak valid',
        );
    });

    it('rejects an end date before the start date', () => {
        expect(() => parseShiftRosterPeriod('2026-12-27', '2026-12-21')).toThrow(
            'Tanggal sampai tidak boleh sebelum tanggal dari',
        );
    });

    it('rejects a period longer than 366 days', () => {
        expect(() => parseShiftRosterPeriod('2026-01-01', '2027-01-02')).toThrow(
            ValidationError,
        );
    });
});

describe('saveShiftRoster validation', () => {
    it.each([
        ['malformed input', null],
        ['missing groups', { from: '2026-12-21', to: '2026-12-27' }],
        ['bad date', { ...validInput, from: '21-12-2026' }],
        ['end before start', { ...validInput, from: '2026-12-28' }],
        [
            'period over 366 days',
            { ...validInput, from: '2025-01-01', to: '2026-12-27' },
        ],
        [
            'employee in two shifts',
            {
                ...validInput,
                groups: [
                    { workShiftId: 's-pagi', employeeIds: ['e-1'] },
                    { workShiftId: 's-sore', employeeIds: ['e-1'] },
                ],
            },
        ],
        [
            'employee twice in one shift',
            {
                ...validInput,
                groups: [{ workShiftId: 's-pagi', employeeIds: ['e-1', 'e-1'] }],
            },
        ],
        [
            'too many employees',
            {
                ...validInput,
                groups: [
                    {
                        workShiftId: 's-pagi',
                        employeeIds: Array.from(
                            { length: MAX_SHIFT_ROSTER_EMPLOYEES + 1 },
                            (_, i) => `e-${i}`,
                        ),
                    },
                ],
            },
        ],
    ])('rejects %s before opening a transaction', async (_label, input) => {
        await expect(save(input)).rejects.toBeInstanceOf(ValidationError);

        expect(db.$transaction).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('rejects a shift that does not exist', async () => {
        tx.workShift.findMany.mockResolvedValue([SHIFTS[0]]);

        await expect(save()).rejects.toThrow('Sebagian shift tidak ditemukan');
        expect(tx.employeeShiftAssignment.createMany).not.toHaveBeenCalled();
    });

    it('rejects an inactive shift and names it', async () => {
        tx.workShift.findMany.mockResolvedValue([
            SHIFTS[0],
            { ...SHIFTS[1], status: 'INACTIVE' },
        ]);

        const error = await save().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BusinessRuleError);
        expect((error as Error).message).toContain('Sore');
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('rejects an unknown employee', async () => {
        tx.employee.findMany.mockResolvedValue(EMPLOYEES.slice(0, 2));

        await expect(save()).rejects.toThrow('Sebagian karyawan tidak ditemukan');
    });

    it('rejects an inactive employee and names them', async () => {
        tx.employee.findMany.mockResolvedValue([
            EMPLOYEES[0],
            { ...EMPLOYEES[1], status: 'INACTIVE' },
            EMPLOYEES[2],
        ]);

        const error = await save().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BusinessRuleError);
        expect((error as Error).message).toContain('Budi');
        expect(tx.employeeShiftAssignment.createMany).not.toHaveBeenCalled();
    });
});

describe('saveShiftRoster writes', () => {
    it('creates period rows for scheduled employees and audits in the same transaction', async () => {
        const result = await save();

        expect(result).toEqual({
            total: 3,
            created: 3,
            updated: 0,
            removed: 0,
            removedOtherPeriod: 0,
            moved: 0,
        });
        expect(tx.employeeShiftAssignment.createMany).toHaveBeenCalledWith({
            data: [
                { employeeId: 'e-1', workShiftId: 's-pagi', effectiveFrom: FROM, effectiveTo: TO },
                { employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: FROM, effectiveTo: TO },
                { employeeId: 'e-3', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO },
            ],
        });
        expect(tx.employeeShiftAssignment.deleteMany).not.toHaveBeenCalled();
        expect(tx.employeeShiftAssignment.updateMany).not.toHaveBeenCalled();
        expect(logActivity).toHaveBeenCalledTimes(1);
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-1',
                action: SHIFT_ROSTER_AUDIT_ACTION,
                entityType: 'EmployeeShiftAssignment',
                entityId: '2026-12-21_2026-12-27',
                tx,
            }),
        );
    });

    it('reads only rows that can change: period starts of scheduled employees and exact rows', async () => {
        await save();

        expect(tx.employeeShiftAssignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    effectiveFrom: { gte: FROM, lte: TO },
                    OR: [
                        { employeeId: { in: ['e-1', 'e-2', 'e-3'] } },
                        { effectiveFrom: FROM, effectiveTo: TO },
                    ],
                },
            }),
        );
    });

    it('applies update, delete and move from the plan in batch queries', async () => {
        tx.employeeShiftAssignment.findMany.mockResolvedValue([
            // e-1: exact row with another shift -> update
            { id: 'r1', employeeId: 'e-1', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO },
            // e-2: open row starting inside the period -> moved to the day after
            { id: 'r2', employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: day('2026-12-23'), effectiveTo: null },
            // e-3: closed row inside the period -> removed
            { id: 'r3', employeeId: 'e-3', workShiftId: 's-pagi', effectiveFrom: day('2026-12-22'), effectiveTo: day('2026-12-24') },
            // e-9: no longer scheduled -> exact row removed
            { id: 'r4', employeeId: 'e-9', workShiftId: 's-pagi', effectiveFrom: FROM, effectiveTo: TO },
        ]);

        const result = await save();

        expect(result).toEqual({
            total: 3,
            created: 2,
            updated: 1,
            removed: 2,
            removedOtherPeriod: 1,
            moved: 1,
        });
        expect(tx.employeeShiftAssignment.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ['r3', 'r4'] } },
        });
        expect(tx.employeeShiftAssignment.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['r1'] } },
            data: { workShiftId: 's-pagi' },
        });
        expect(tx.employeeShiftAssignment.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['r2'] } },
            data: { effectiveFrom: day('2026-12-28') },
        });
        expect(tx.employeeShiftAssignment.createMany).toHaveBeenCalledWith({
            data: [
                { employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: FROM, effectiveTo: TO },
                { employeeId: 'e-3', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO },
            ],
        });
    });

    it('records enough in the audit to restore removed and moved rows', async () => {
        tx.employeeShiftAssignment.findMany.mockResolvedValue([
            { id: 'r2', employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: day('2026-12-23'), effectiveTo: null },
            { id: 'r3', employeeId: 'e-3', workShiftId: 's-pagi', effectiveFrom: day('2026-12-22'), effectiveTo: day('2026-12-24') },
        ]);

        await save();

        const audit = vi.mocked(logActivity).mock.calls[0][0];
        expect(audit.details).toBe(
            'Jadwal shift 2026-12-21 s.d. 2026-12-27: 3 karyawan (Pagi 2, Sore 1); baris dihapus 1, digeser 1',
        );
        expect(audit.changes).toMatchObject({
            remove: [
                {
                    id: 'r3',
                    employeeId: 'e-3',
                    workShiftId: 's-pagi',
                    effectiveFrom: '2026-12-22',
                    effectiveTo: '2026-12-24',
                },
            ],
            moveStart: [{ id: 'r2', from: '2026-12-23', to: '2026-12-28' }],
        });
    });

    it('writes nothing and skips the audit when nothing changes', async () => {
        tx.employeeShiftAssignment.findMany.mockResolvedValue(
            ['e-1', 'e-2'].map((employeeId, i) => ({
                id: `r${i}`,
                employeeId,
                workShiftId: 's-pagi',
                effectiveFrom: FROM,
                effectiveTo: TO,
            })).concat([
                { id: 'r9', employeeId: 'e-3', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO },
            ]),
        );

        const result = await save();

        expect(result).toEqual({
            total: 3,
            created: 0,
            updated: 0,
            removed: 0,
            removedOtherPeriod: 0,
            moved: 0,
        });
        expect(tx.employeeShiftAssignment.deleteMany).not.toHaveBeenCalled();
        expect(tx.employeeShiftAssignment.createMany).not.toHaveBeenCalled();
        expect(tx.employeeShiftAssignment.updateMany).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });

    it('clears a period when every column is emptied', async () => {
        tx.workShift.findMany.mockResolvedValue([]);
        tx.employee.findMany.mockResolvedValue([]);
        tx.employeeShiftAssignment.findMany.mockResolvedValue([
            { id: 'r1', employeeId: 'e-1', workShiftId: 's-pagi', effectiveFrom: FROM, effectiveTo: TO },
        ]);

        const result = await save({ ...validInput, groups: [] });

        expect(result).toEqual({
            total: 0,
            created: 0,
            updated: 0,
            removed: 1,
            removedOtherPeriod: 0,
            moved: 0,
        });
        expect(tx.workShift.findMany).not.toHaveBeenCalled();
        expect(tx.employee.findMany).not.toHaveBeenCalled();
        expect(tx.employeeShiftAssignment.deleteMany).toHaveBeenCalledWith({
            where: { id: { in: ['r1'] } },
        });
        expect(logActivity).toHaveBeenCalledTimes(1);
    });
});

describe('loadShiftRoster', () => {
    const shiftRows = [
        { id: 's-pagi', name: 'Pagi', startTime: '07:00', endTime: '15:00' },
        { id: 's-sore', name: 'Sore', startTime: '15:00', endTime: '23:00' },
    ];

    beforeEach(() => {
        db.workShift.findMany.mockResolvedValue(shiftRows);
        db.employee.findMany.mockResolvedValue([
            { id: 'e-1', code: 'EMP-1', name: 'Ali' },
            { id: 'e-2', code: 'EMP-2', name: 'Budi' },
            { id: 'e-3', code: 'EMP-3', name: 'Citra' },
            { id: 'e-4', code: 'EMP-4', name: 'Dewi' },
        ]);
        db.employeeShiftAssignment.findMany.mockResolvedValue([
            // newest first, as ordered by the query
            { employeeId: 'e-1', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO, workShift: { name: 'Sore' } },
            { employeeId: 'e-1', workShiftId: 's-pagi', effectiveFrom: day('2026-01-01'), effectiveTo: null, workShift: { name: 'Pagi' } },
            { employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: day('2026-01-01'), effectiveTo: null, workShift: { name: 'Pagi' } },
            // same start but longer: not an exact period row
            { employeeId: 'e-3', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: day('2026-12-31'), workShift: { name: 'Sore' } },
            // exact row of a shift that is no longer active
            { employeeId: 'e-4', workShiftId: 's-lama', effectiveFrom: FROM, effectiveTo: TO, workShift: { name: 'Lama' } },
        ]);
    });

    it('maps the exact period row to rosterShiftId and the covering row to currentShiftName', async () => {
        const roster = await loadShiftRoster(client, FROM, TO);

        expect(roster.shifts).toEqual(shiftRows);
        expect(
            roster.employees.map(({ id, rosterShiftId, currentShiftName }) => ({
                id,
                rosterShiftId,
                currentShiftName,
            })),
        ).toEqual([
            { id: 'e-1', rosterShiftId: 's-sore', currentShiftName: 'Sore' },
            { id: 'e-2', rosterShiftId: null, currentShiftName: 'Pagi' },
            { id: 'e-3', rosterShiftId: null, currentShiftName: 'Sore' },
            { id: 'e-4', rosterShiftId: null, currentShiftName: 'Lama' },
        ]);
        expect(roster.employees[0]).toEqual(
            expect.objectContaining({ code: 'EMP-1', name: 'Ali' }),
        );
    });

    it('tells where each current shift comes from: fixed shift or a period schedule', async () => {
        const roster = await loadShiftRoster(client, FROM, TO);

        expect(roster.employees.map((e) => e.currentShiftPeriod)).toEqual([
            { from: '2026-12-21', to: '2026-12-27' },
            null,
            { from: '2026-12-21', to: '2026-12-31' },
            { from: '2026-12-21', to: '2026-12-27' },
        ]);
    });

    it('flags a current schedule that points to an inactive shift', async () => {
        const roster = await loadShiftRoster(client, FROM, TO);

        expect(roster.employees.map((e) => e.hasInactiveShift)).toEqual([
            false,
            false,
            false,
            true,
        ]);
    });

    it('flags another overlapping period schedule or a row starting inside the period, but not the fixed shift or the exact row', async () => {
        db.employeeShiftAssignment.findMany.mockResolvedValue([
            // e-1: only the exact row and an older fixed shift -> nothing else to warn about
            { employeeId: 'e-1', workShiftId: 's-sore', effectiveFrom: FROM, effectiveTo: TO, workShift: { name: 'Sore' } },
            { employeeId: 'e-1', workShiftId: 's-pagi', effectiveFrom: day('2026-01-01'), effectiveTo: null, workShift: { name: 'Pagi' } },
            // e-2: an open row that starts inside the period -> would be restarted
            { employeeId: 'e-2', workShiftId: 's-sore', effectiveFrom: day('2026-12-24'), effectiveTo: null, workShift: { name: 'Sore' } },
            { employeeId: 'e-2', workShiftId: 's-pagi', effectiveFrom: day('2026-01-01'), effectiveTo: null, workShift: { name: 'Pagi' } },
            // e-3: a period schedule that began earlier and overlaps
            { employeeId: 'e-3', workShiftId: 's-sore', effectiveFrom: day('2026-12-14'), effectiveTo: day('2026-12-22'), workShift: { name: 'Sore' } },
        ]);

        const roster = await loadShiftRoster(client, FROM, TO);

        expect(roster.employees.map((e) => e.hasOtherPeriodSchedule)).toEqual([
            false,
            true,
            true,
            false,
        ]);
        // the row that starts after "from" is not the one in effect on "from"
        expect(roster.employees[1].currentShiftName).toBe('Pagi');
        expect(roster.employees[1].currentShiftPeriod).toBeNull();
    });

    it('uses a fixed number of queries and the active/ordering filters', async () => {
        await loadShiftRoster(client, FROM, TO);

        expect(db.workShift.findMany).toHaveBeenCalledTimes(1);
        expect(db.employee.findMany).toHaveBeenCalledTimes(1);
        expect(db.employeeShiftAssignment.findMany).toHaveBeenCalledTimes(1);
        expect(db.workShift.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: 'ACTIVE' },
                orderBy: { startTime: 'asc' },
            }),
        );
        expect(db.employee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: 'ACTIVE' },
                orderBy: { name: 'asc' },
            }),
        );
        expect(db.employeeShiftAssignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    employee: { status: 'ACTIVE' },
                    effectiveFrom: { lte: TO },
                    OR: [{ effectiveTo: null }, { effectiveTo: { gte: FROM } }],
                },
                orderBy: { effectiveFrom: 'desc' },
            }),
        );
    });
});

describe('previewShiftRoster', () => {
    const inside = {
        id: 'r2',
        employeeId: 'e-2',
        workShiftId: 's-pagi',
        effectiveFrom: day('2026-12-23'),
        effectiveTo: null,
    };
    const closed = {
        id: 'r3',
        employeeId: 'e-3',
        workShiftId: 's-pagi',
        effectiveFrom: day('2026-12-22'),
        effectiveTo: day('2026-12-24'),
    };
    const oldShiftRow = {
        id: 'r4',
        employeeId: 'e-9',
        workShiftId: 's-lama',
        effectiveFrom: FROM,
        effectiveTo: TO,
    };
    const rows = [inside, closed, oldShiftRow];

    beforeEach(() => {
        for (const store of [tx, db]) {
            store.workShift.findMany.mockImplementation(
                async ({ where }: { where: { id: { in: string[] } } }) =>
                    [
                        ...SHIFTS,
                        { id: 's-lama', name: 'Lama', status: 'INACTIVE' },
                    ].filter((s) => where.id.in.includes(s.id)),
            );
            store.employee.findMany.mockImplementation(
                async ({ where }: { where: { id: { in: string[] } } }) =>
                    [
                        ...EMPLOYEES.map((e) => ({ ...e, code: `C-${e.id}` })),
                        { id: 'e-9', code: 'C-e-9', name: 'Eko', status: 'ACTIVE' },
                    ].filter((e) => where.id.in.includes(e.id)),
            );
            store.employeeShiftAssignment.findMany.mockResolvedValue(rows);
        }
    });

    it('lists what the save would delete or restart that the board does not show', async () => {
        const preview = await previewShiftRoster(client, validInput);

        expect(preview.impacts.map((i) => [i.employeeName, i.kind])).toEqual([
            ['Budi', 'RESTARTED'],
            ['Citra', 'REMOVED'],
            ['Eko', 'REMOVED_INACTIVE_SHIFT'],
        ]);
        expect(preview).toEqual(
            expect.objectContaining({
                removedCount: 1,
                shortenedCount: 1,
                hiddenCount: 1,
            }),
        );
        expect(preview.impacts[0]).toEqual(
            expect.objectContaining({
                employeeCode: 'C-e-2',
                shiftName: 'Pagi',
                from: '2026-12-23',
                to: null,
                newFrom: '2026-12-28',
            }),
        );
    });

    it('is built from the same plan as the save: same rows removed and moved', async () => {
        const preview = await previewShiftRoster(client, validInput);
        const saved = await save();

        const reported = preview.removedCount + preview.hiddenCount;
        expect(reported).toBe(saved.removed);
        expect(preview.shortenedCount).toBe(saved.moved);
        expect(saved.removedOtherPeriod).toBe(preview.removedCount);
        const removeCall = tx.employeeShiftAssignment.deleteMany.mock.calls[0][0];
        expect(removeCall.where.id.in.sort()).toEqual(['r3', 'r4']);
    });

    it('reads with the same row query as the save and writes nothing', async () => {
        await previewShiftRoster(client, validInput);

        expect(db.employeeShiftAssignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    effectiveFrom: { gte: FROM, lte: TO },
                    OR: [
                        { employeeId: { in: ['e-1', 'e-2', 'e-3'] } },
                        { effectiveFrom: FROM, effectiveTo: TO },
                    ],
                },
            }),
        );
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
        const writes = Object.values(tx.employeeShiftAssignment).filter(
            (fn) => fn !== tx.employeeShiftAssignment.findMany,
        );
        writes.forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it('returns an empty preview when nothing outside the board changes', async () => {
        db.employeeShiftAssignment.findMany.mockResolvedValue([]);

        const preview = await previewShiftRoster(client, validInput);

        expect(preview).toEqual({
            impacts: [],
            removedCount: 0,
            shortenedCount: 0,
            hiddenCount: 0,
        });
    });

    it('rejects invalid input the same way as the save', async () => {
        await expect(
            previewShiftRoster(client, { ...validInput, from: '21-12-2026' }),
        ).rejects.toThrow(ValidationError);
        await expect(previewShiftRoster(client, null)).rejects.toThrow(
            'Jadwal shift tidak valid',
        );
        expect(db.employeeShiftAssignment.findMany).not.toHaveBeenCalled();
    });

    it('rejects an inactive target shift like the save does', async () => {
        await expect(
            previewShiftRoster(client, {
                ...validInput,
                groups: [{ workShiftId: 's-lama', employeeIds: ['e-1'] }],
            }),
        ).rejects.toThrow(BusinessRuleError);
    });
});
