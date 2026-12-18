import { describe, expect, it } from 'vitest';
import {
    buildShiftRosterPreview,
    countRemovedOtherPeriod,
    planShiftRoster,
    type ExistingAssignment,
    type ImpactLookups,
} from '../shift-roster-plan';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const FROM = day('2026-12-21');
const TO = day('2026-12-27');
const AFTER = day('2026-12-28');

function row(
    id: string,
    employeeId: string,
    workShiftId: string,
    effectiveFrom: string,
    effectiveTo: string | null,
): ExistingAssignment {
    return {
        id,
        employeeId,
        workShiftId,
        effectiveFrom: day(effectiveFrom),
        effectiveTo: effectiveTo ? day(effectiveTo) : null,
    };
}

const plan = (
    targets: [string, string][],
    existing: ExistingAssignment[],
    period: { from: Date; to: Date } = { from: FROM, to: TO },
) => planShiftRoster({ ...period, targets: new Map(targets), existing });

describe('planShiftRoster', () => {
    it('creates a period row for a scheduled employee without one', () => {
        const result = plan([['e1', 'pagi']], []);

        expect(result).toEqual({
            create: [{ employeeId: 'e1', workShiftId: 'pagi' }],
            updateShift: [],
            remove: [],
            moveStart: [],
        });
    });

    it('changes the shift of an exact period row', () => {
        const exact = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27');

        const result = plan([['e1', 'malam']], [exact]);

        expect(result.updateShift).toEqual([{ id: 'r1', workShiftId: 'malam' }]);
        expect(result.create).toEqual([]);
        expect(result.remove).toEqual([]);
    });

    it('produces an empty plan when saving the same schedule again', () => {
        const exact = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27');

        const result = plan([['e1', 'pagi']], [exact]);

        expect(result).toEqual({
            create: [],
            updateShift: [],
            remove: [],
            moveStart: [],
        });
    });

    it('keeps one exact row and removes the duplicates', () => {
        const rows = [
            row('r1', 'e1', 'sore', '2026-12-21', '2026-12-27'),
            row('r2', 'e1', 'pagi', '2026-12-21', '2026-12-27'),
            row('r3', 'e1', 'malam', '2026-12-21', '2026-12-27'),
        ];

        const result = plan([['e1', 'pagi']], rows);

        expect(result.remove.map((r) => r.id)).toEqual(['r1', 'r3']);
        expect(result.updateShift).toEqual([]);
        expect(result.create).toEqual([]);
    });

    it('updates the first exact duplicate when none has the wanted shift', () => {
        const rows = [
            row('r1', 'e1', 'sore', '2026-12-21', '2026-12-27'),
            row('r2', 'e1', 'malam', '2026-12-21', '2026-12-27'),
        ];

        const result = plan([['e1', 'pagi']], rows);

        expect(result.updateShift).toEqual([{ id: 'r1', workShiftId: 'pagi' }]);
        expect(result.remove.map((r) => r.id)).toEqual(['r2']);
    });

    it('removes the exact row of an employee taken out of the schedule', () => {
        const exact = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27');
        const other = row('r2', 'e1', 'kantor', '2026-12-22', null);

        const result = plan([], [exact, other]);

        expect(result.remove).toEqual([exact]);
        expect(result.moveStart).toEqual([]);
        expect(result.updateShift).toEqual([]);
    });

    it('leaves non-scheduled employees without an exact row untouched', () => {
        const other = row('r2', 'e2', 'kantor', '2026-12-01', null);

        const result = plan([['e1', 'pagi']], [other]);

        expect(result.remove).toEqual([]);
        expect(result.moveStart).toEqual([]);
        expect(result.create).toEqual([{ employeeId: 'e1', workShiftId: 'pagi' }]);
    });

    it('moves an open-ended row that starts inside the period to the day after it', () => {
        const open = row('r1', 'e1', 'kantor', '2026-12-23', null);

        const result = plan([['e1', 'pagi']], [open]);

        expect(result.moveStart).toEqual([{ id: 'r1', effectiveFrom: AFTER }]);
        expect(result.remove).toEqual([]);
    });

    it('moves a row that starts inside the period and ends after it', () => {
        const longer = row('r1', 'e1', 'kantor', '2026-12-21', '2026-12-31');

        const result = plan([['e1', 'pagi']], [longer]);

        expect(result.moveStart).toEqual([{ id: 'r1', effectiveFrom: AFTER }]);
    });

    it('removes a row that starts inside the period and ends within it', () => {
        const inside = row('r1', 'e1', 'kantor', '2026-12-22', '2026-12-24');
        const endsOnLastDay = row('r2', 'e1', 'kantor', '2026-12-25', '2026-12-27');

        const result = plan([['e1', 'pagi']], [inside, endsOnLastDay]);

        expect(result.remove).toEqual([inside, endsOnLastDay]);
        expect(result.moveStart).toEqual([]);
    });

    it('never touches a row that starts before the period', () => {
        const earlier = row('r1', 'e1', 'kantor', '2026-12-01', null);
        const earlierClosed = row('r2', 'e1', 'kantor', '2026-12-10', '2026-12-22');

        const result = plan([['e1', 'pagi']], [earlier, earlierClosed]);

        expect(result.remove).toEqual([]);
        expect(result.moveStart).toEqual([]);
        expect(result.updateShift).toEqual([]);
    });

    it('does not touch a row that starts after the period', () => {
        const later = row('r1', 'e1', 'kantor', '2026-12-28', null);

        const result = plan([['e1', 'pagi']], [later]);

        expect(result.remove).toEqual([]);
        expect(result.moveStart).toEqual([]);
    });

    it('handles a one-day period', () => {
        const one = day('2026-12-24');
        const exact = row('r1', 'e1', 'pagi', '2026-12-24', '2026-12-24');
        const open = row('r2', 'e2', 'kantor', '2026-12-24', null);

        const result = plan(
            [
                ['e1', 'sore'],
                ['e2', 'malam'],
            ],
            [exact, open],
            { from: one, to: one },
        );

        expect(result.updateShift).toEqual([{ id: 'r1', workShiftId: 'sore' }]);
        expect(result.moveStart).toEqual([
            { id: 'r2', effectiveFrom: day('2026-12-25') },
        ]);
        expect(result.create).toEqual([{ employeeId: 'e2', workShiftId: 'malam' }]);
    });

    it('does not treat a row with the same start but another end as exact', () => {
        const longer = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-31');

        const result = plan([['e1', 'pagi']], [longer]);

        expect(result.create).toEqual([{ employeeId: 'e1', workShiftId: 'pagi' }]);
        expect(result.moveStart).toEqual([{ id: 'r1', effectiveFrom: AFTER }]);
    });

    it('does not mutate its input', () => {
        const rows = [row('r1', 'e1', 'kantor', '2026-12-23', null)];
        const targets = new Map([['e1', 'pagi']]);
        const snapshot = JSON.stringify(rows);

        planShiftRoster({ from: FROM, to: TO, targets, existing: rows });

        expect(JSON.stringify(rows)).toBe(snapshot);
        expect(targets.size).toBe(1);
        expect(FROM.toISOString()).toBe('2026-12-21T00:00:00.000Z');
    });
});

describe('buildShiftRosterPreview', () => {
    const period = { from: FROM, to: TO };
    const lookups: ImpactLookups = {
        shifts: new Map([
            ['pagi', { name: 'Pagi', isActive: true }],
            ['sore', { name: 'Sore', isActive: true }],
            ['lama', { name: 'Lama', isActive: false }],
        ]),
        employees: new Map([
            ['e1', { code: 'EMP-1', name: 'Budi', isActive: true }],
            ['e2', { code: 'EMP-2', name: 'Ali', isActive: true }],
            ['e3', { code: 'EMP-3', name: 'Citra', isActive: false }],
        ]),
    };
    const preview = (
        targets: [string, string][],
        existing: ExistingAssignment[],
    ) =>
        buildShiftRosterPreview({
            plan: plan(targets, existing),
            existing,
            period,
            lookups,
        });

    it('is empty when only the board itself changes', () => {
        const exact = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27');

        const result = preview([['e1', 'sore']], [exact]);

        expect(result).toEqual({
            impacts: [],
            removedCount: 0,
            shortenedCount: 0,
            hiddenCount: 0,
        });
    });

    it('does not report an employee that was deliberately emptied on the board', () => {
        const exact = row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27');

        expect(preview([], [exact]).impacts).toEqual([]);
    });

    it('reports other-period rows that are removed, with employee, old period and shift', () => {
        const inside = row('r1', 'e1', 'sore', '2026-12-22', '2026-12-24');

        const result = preview([['e1', 'pagi']], [inside]);

        expect(result.impacts).toEqual([
            {
                kind: 'REMOVED',
                employeeId: 'e1',
                employeeCode: 'EMP-1',
                employeeName: 'Budi',
                shiftName: 'Sore',
                from: '2026-12-22',
                to: '2026-12-24',
                newFrom: null,
            },
        ]);
        expect(result.removedCount).toBe(1);
    });

    it('reports rows that restart after the period, open-ended or not', () => {
        const open = row('r1', 'e1', 'sore', '2026-12-23', null);
        const longer = row('r2', 'e2', 'pagi', '2026-12-21', '2026-12-31');

        const result = preview(
            [
                ['e1', 'pagi'],
                ['e2', 'sore'],
            ],
            [open, longer],
        );

        expect(result.impacts).toEqual([
            expect.objectContaining({
                kind: 'RESTARTED',
                employeeName: 'Ali',
                from: '2026-12-21',
                to: '2026-12-31',
                newFrom: '2026-12-28',
            }),
            expect.objectContaining({
                kind: 'RESTARTED',
                employeeName: 'Budi',
                from: '2026-12-23',
                to: null,
                newFrom: '2026-12-28',
            }),
        ]);
        expect(result.shortenedCount).toBe(2);
        expect(result.removedCount).toBe(0);
    });

    it('reports an exact row of an inactive shift that the board cannot show', () => {
        const exact = row('r1', 'e1', 'lama', '2026-12-21', '2026-12-27');

        const result = preview([], [exact]);

        expect(result.impacts).toEqual([
            expect.objectContaining({
                kind: 'REMOVED_INACTIVE_SHIFT',
                employeeName: 'Budi',
                shiftName: 'Lama',
            }),
        ]);
        expect(result.hiddenCount).toBe(1);
        expect(result.removedCount).toBe(0);
    });

    it('does not report an inactive-shift row when the employee is moved to an active shift', () => {
        const exact = row('r1', 'e1', 'lama', '2026-12-21', '2026-12-27');

        expect(preview([['e1', 'pagi']], [exact]).impacts).toEqual([]);
    });

    it('reports an exact row of an inactive employee that the board does not list', () => {
        const exact = row('r1', 'e3', 'pagi', '2026-12-21', '2026-12-27');

        const result = preview([], [exact]);

        expect(result.impacts).toEqual([
            expect.objectContaining({
                kind: 'REMOVED_INACTIVE_EMPLOYEE',
                employeeName: 'Citra',
            }),
        ]);
        expect(result.hiddenCount).toBe(1);
    });

    it('lists affected rows by employee name then start date', () => {
        const rows = [
            row('r1', 'e1', 'sore', '2026-12-25', '2026-12-26'),
            row('r2', 'e2', 'sore', '2026-12-22', '2026-12-23'),
            row('r3', 'e1', 'sore', '2026-12-22', '2026-12-23'),
        ];

        const result = preview(
            [
                ['e1', 'pagi'],
                ['e2', 'pagi'],
            ],
            rows,
        );

        expect(result.impacts.map((i) => [i.employeeName, i.from])).toEqual([
            ['Ali', '2026-12-22'],
            ['Budi', '2026-12-22'],
            ['Budi', '2026-12-25'],
        ]);
    });

    it('lists exactly the rows the save plan removes or moves outside the board', () => {
        const rows = [
            row('r1', 'e1', 'sore', '2026-12-22', '2026-12-24'),
            row('r2', 'e2', 'pagi', '2026-12-23', null),
            row('r3', 'e3', 'lama', '2026-12-21', '2026-12-27'),
        ];
        const savePlan = plan([['e1', 'pagi'], ['e2', 'sore']], rows);

        const result = buildShiftRosterPreview({
            plan: savePlan,
            existing: rows,
            period,
            lookups,
        });

        const removedIds = savePlan.remove.map((r) => r.employeeId).sort();
        const movedIds = savePlan.moveStart.map(
            (m) => rows.find((r) => r.id === m.id)?.employeeId,
        );
        expect(
            result.impacts
                .filter((i) => i.kind !== 'RESTARTED')
                .map((i) => i.employeeId)
                .sort(),
        ).toEqual(removedIds);
        expect(
            result.impacts
                .filter((i) => i.kind === 'RESTARTED')
                .map((i) => i.employeeId),
        ).toEqual(movedIds);
    });

    it('falls back to a neutral name for an id the lookups do not know', () => {
        const inside = row('r1', 'e9', 'zzz', '2026-12-22', '2026-12-24');
        const result = buildShiftRosterPreview({
            plan: plan([['e9', 'pagi']], [inside]),
            existing: [inside],
            period,
            lookups,
        });

        expect(result.impacts[0]).toEqual(
            expect.objectContaining({
                employeeName: 'Karyawan tidak dikenal',
                shiftName: 'Shift tidak dikenal',
            }),
        );
    });
});

describe('countRemovedOtherPeriod', () => {
    it('counts removed rows of other periods but not the exact rows removed from the board', () => {
        const rows = [
            row('r1', 'e1', 'pagi', '2026-12-21', '2026-12-27'),
            row('r2', 'e2', 'sore', '2026-12-22', '2026-12-24'),
        ];
        const result = plan([['e2', 'pagi']], rows);

        expect(result.remove).toHaveLength(2);
        expect(countRemovedOtherPeriod(result, { from: FROM, to: TO })).toBe(1);
    });
});
