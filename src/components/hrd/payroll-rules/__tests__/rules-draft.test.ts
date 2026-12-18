import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import {
    describeRetroactiveChanges,
    isDraftChanged,
    parseIntegerInRange,
    policyFromDraft,
    toDraft,
} from '../rules-draft';

const base = DEFAULT_WEEKLY_PAYROLL_POLICY;
const tolerancePolicy: WeeklyPayrollPolicy = {
    ...base,
    dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 15 },
};
const bonusPolicy: WeeklyPayrollPolicy = {
    ...base,
    attendanceBonus: { ...base.attendanceBonus, enabled: true },
};

describe('parseIntegerInRange', () => {
    it.each([
        ['15', 15],
        [' 20 ', 20],
        ['1', 1],
        ['240', 240],
    ])('accepts %j', (text, expected) => {
        expect(parseIntegerInRange(text, 1, 240)).toBe(expected);
    });

    it.each(['', ' ', '0', '241', '1.5', '-5', '1e2', 'abc', '12a'])(
        'rejects %j',
        (text) => {
            expect(parseIntegerInRange(text, 1, 240)).toBeNull();
        },
    );
});

describe('toDraft / isDraftChanged', () => {
    it('keeps the typed numbers as text', () => {
        const draft = toDraft(base);

        expect(draft.policy).toBe(base);
        expect(draft.toleranceMinutes).toBe('15');
        expect(draft.minDaysPresent).toBe('6');
        expect(draft.overtimeToleranceMinutes).toBe('0');
    });

    it('sees a typed overtime tolerance as a change', () => {
        const draft = toDraft(base);

        expect(
            isDraftChanged({ ...draft, overtimeToleranceMinutes: '10' }, base),
        ).toBe(true);
    });

    it('detects a changed choice or a changed typed number', () => {
        const draft = toDraft(base);

        expect(isDraftChanged(draft, base)).toBe(false);
        expect(
            isDraftChanged({ ...draft, policy: { ...base, weekStartDay: 5 } }, base),
        ).toBe(true);
        expect(isDraftChanged({ ...draft, minDaysPresent: '5' }, base)).toBe(
            true,
        );
    });
});

describe('policyFromDraft', () => {
    it('returns the same rules for an untouched draft', () => {
        expect(policyFromDraft(toDraft(bonusPolicy))).toEqual({
            ok: true,
            policy: bonusPolicy,
        });
    });

    it('applies the typed tolerance and minimum days', () => {
        const result = policyFromDraft({
            policy: { ...tolerancePolicy, attendanceBonus: bonusPolicy.attendanceBonus },
            toleranceMinutes: '30',
            overtimeToleranceMinutes: '0',
            minDaysPresent: '5',
        });

        expect(result).toMatchObject({
            ok: true,
            policy: {
                dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 30 },
                attendanceBonus: { enabled: true, minDaysPresent: 5 },
            },
        });
    });

    it.each(['', '0', '241', '12,5'])(
        'refuses tolerance %j while the tolerance choice is in use',
        (toleranceMinutes) => {
            const result = policyFromDraft({
                ...toDraft(tolerancePolicy),
                toleranceMinutes,
            });

            expect(result).toEqual({
                ok: false,
                error: 'Isi toleransi upah harian dengan angka 1–240 menit',
            });
        },
    );

    it.each(['', '0', '8'])(
        'refuses minimum days %j while premi hadir is on',
        (minDaysPresent) => {
            const result = policyFromDraft({
                ...toDraft(bonusPolicy),
                minDaysPresent,
            });

            expect(result).toEqual({
                ok: false,
                error: 'Isi minimal hari hadir dengan angka 1–7',
            });
        },
    );

    it('keeps the last saved number when the related choice is not in use', () => {
        const result = policyFromDraft({
            policy: base,
            toleranceMinutes: '',
            overtimeToleranceMinutes: '0',
            minDaysPresent: 'x',
        });

        expect(result).toEqual({ ok: true, policy: base });
    });

    it('applies the typed overtime tolerance and keeps the early-arrival choice', () => {
        const result = policyFromDraft({
            ...toDraft({
                ...base,
                overtime: { ...base.overtime, earlyArrivalCountsAsOvertime: false },
            }),
            overtimeToleranceMinutes: '10',
        });

        expect(result).toMatchObject({
            ok: true,
            policy: {
                overtime: {
                    source: 'AUTO',
                    toleranceMinutes: 10,
                    earlyArrivalCountsAsOvertime: false,
                },
            },
        });
    });

    it.each(['0', '120'])('accepts overtime tolerance %j at the bounds', (text) => {
        const result = policyFromDraft({
            ...toDraft(base),
            overtimeToleranceMinutes: text,
        });

        expect(result).toMatchObject({
            ok: true,
            policy: { overtime: { toleranceMinutes: Number(text) } },
        });
    });

    it.each(['', '121', '-1', '1.5', 'x'])(
        'refuses overtime tolerance %j',
        (overtimeToleranceMinutes) => {
            const result = policyFromDraft({
                ...toDraft(base),
                overtimeToleranceMinutes,
            });

            expect(result).toEqual({
                ok: false,
                error: 'Isi batas lembur yang tidak dihitung dengan angka 0–120 menit',
            });
        },
    );

    it('does not change the draft it was given', () => {
        const draft = toDraft(tolerancePolicy);
        const snapshot = JSON.stringify(draft);

        policyFromDraft({ ...draft, toleranceMinutes: '45' });

        expect(JSON.stringify(draft)).toBe(snapshot);
    });
});

describe('describeRetroactiveChanges', () => {
    it('has nothing to confirm when only pay rules of a week change', () => {
        expect(describeRetroactiveChanges(base, tolerancePolicy)).toEqual([]);
        expect(describeRetroactiveChanges(base, bonusPolicy)).toEqual([]);
        expect(
            describeRetroactiveChanges(base, {
                ...base,
                rounding: { unit: 1000, direction: 'UP' },
            }),
        ).toEqual([]);
    });

    it('names the old and the new pay week when the first day changes', () => {
        const changes = describeRetroactiveChanges(base, {
            ...base,
            weekStartDay: 6,
        });

        expect(changes).toHaveLength(1);
        expect(changes[0]).toContain('dari Senin–Minggu menjadi Sabtu–Jumat');
    });

    it('flags a change of the BPJS deduction timing in either direction', () => {
        const everyWeek: WeeklyPayrollPolicy = {
            ...base,
            bpjs: { timing: 'EVERY_WEEK' },
        };

        expect(describeRetroactiveChanges(base, everyWeek)).toHaveLength(1);
        expect(describeRetroactiveChanges(everyWeek, base)[0]).toContain(
            'Waktu potong BPJS berubah',
        );
    });

    it('flags a change of the piece work attendance rule in either direction', () => {
        const withoutAttendance: WeeklyPayrollPolicy = {
            ...base,
            pieceWork: { requireAttendance: false },
        };
        const expected =
            'Aturan upah borongan berubah. Upah borongan dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.';

        expect(describeRetroactiveChanges(base, withoutAttendance)).toEqual([
            expected,
        ]);
        expect(describeRetroactiveChanges(withoutAttendance, base)).toEqual([
            expected,
        ]);
    });

    it('lists all three changes, piece work last', () => {
        const changes = describeRetroactiveChanges(base, {
            ...base,
            weekStartDay: 5,
            bpjs: { timing: 'EVERY_WEEK' },
            pieceWork: { requireAttendance: false },
        });

        expect(changes).toHaveLength(3);
        expect(changes[2]).toContain('upah borongan');
    });

    it('flags a change of the overtime tolerance or the early-arrival rule', () => {
        const expected =
            'Aturan hitung lembur berubah. Jam lembur di rekap absensi dan upah lembur (aturan Otomatis / batas jam absensi) dihitung ulang, termasuk di minggu yang sudah dibayar.';
        const withTolerance: WeeklyPayrollPolicy = {
            ...base,
            overtime: { ...base.overtime, toleranceMinutes: 10 },
        };
        const withoutEarly: WeeklyPayrollPolicy = {
            ...base,
            overtime: { ...base.overtime, earlyArrivalCountsAsOvertime: false },
        };

        expect(describeRetroactiveChanges(base, withTolerance)).toEqual([
            expected,
        ]);
        expect(describeRetroactiveChanges(withTolerance, base)).toEqual([
            expected,
        ]);
        expect(describeRetroactiveChanges(base, withoutEarly)).toEqual([
            expected,
        ]);
    });

    it('stays quiet when only the overtime source changes', () => {
        expect(
            describeRetroactiveChanges(base, {
                ...base,
                overtime: { ...base.overtime, source: 'NONE' },
            }),
        ).toEqual([]);
    });

    it('lists both changes, pay week first', () => {
        const changes = describeRetroactiveChanges(base, {
            ...base,
            weekStartDay: 5,
            bpjs: { timing: 'EVERY_WEEK' },
        });

        expect(changes).toHaveLength(2);
        expect(changes[0]).toContain('Jumat–Kamis');
        expect(changes[1]).toContain('BPJS');
    });
});
