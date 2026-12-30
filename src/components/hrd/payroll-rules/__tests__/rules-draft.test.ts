import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import {
    currentPayWeekStart,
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
const structuredCloneLike = (policy: WeeklyPayrollPolicy): WeeklyPayrollPolicy =>
    JSON.parse(JSON.stringify(policy));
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
                error: 'Isi toleransi lembur dengan angka 0–120 menit',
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
    it('returns nothing when no section changed', () => {
        expect(describeRetroactiveChanges(base, base)).toEqual([]);
        expect(
            describeRetroactiveChanges(base, structuredCloneLike(base)),
        ).toEqual([]);
    });

    it.each([
        [
            'daily wage mode',
            { ...base, dailyWage: { ...base.dailyWage, mode: 'FULL_DAY' } },
            'Cara hitung upah harian berubah',
        ],
        [
            'daily wage tolerance while that mode is used',
            {
                ...tolerancePolicy,
                dailyWage: { mode: 'TOLERANCE', toleranceMinutes: 30 },
            },
            'Cara hitung upah harian berubah',
            tolerancePolicy,
        ],
        [
            'overtime source',
            { ...base, overtime: { ...base.overtime, source: 'NONE' } },
            'Sumber atau dasar upah lembur berubah',
        ],
        [
            'attendance bonus switch',
            bonusPolicy,
            'Aturan premi hadir berubah',
        ],
        [
            'rounding unit',
            { ...base, rounding: { unit: 1000, direction: 'NEAREST' } },
            'Aturan pembulatan berubah',
        ],
    ] as [string, WeeklyPayrollPolicy, string, WeeklyPayrollPolicy?][])(
        'gives one line when the %s changes',
        (_name, next, expected, from = base) => {
            const changes = describeRetroactiveChanges(from, next);

            expect(changes).toHaveLength(1);
            expect(changes[0]).toContain(expected);
        },
    );

    it('gives a line for every attendance bonus field while the bonus is on', () => {
        const fields: Partial<WeeklyPayrollPolicy['attendanceBonus']>[] = [
            { defaultAmount: 50_000 },
            { minDaysPresent: 5 },
            { leaveRule: 'PAID_LEAVE_COUNTS' },
            { lateForfeits: true },
        ];

        fields.forEach((patch) => {
            const next = {
                ...bonusPolicy,
                attendanceBonus: { ...bonusPolicy.attendanceBonus, ...patch },
            };

            expect(describeRetroactiveChanges(bonusPolicy, next)).toEqual([
                'Aturan premi hadir berubah. Premi hadir dihitung ulang dengan cara baru, termasuk di minggu yang sudah dibayar.',
            ]);
        });
    });

    it('gives a line for the manual overtime basis only under the manual source', () => {
        const manual: WeeklyPayrollPolicy = {
            ...base,
            overtime: { ...base.overtime, source: 'MANUAL' },
        };
        const approved: WeeklyPayrollPolicy = {
            ...manual,
            overtime: { ...manual.overtime, manualBasis: 'APPROVED_HOURS' },
        };
        const hiddenBasis: WeeklyPayrollPolicy = {
            ...base,
            overtime: { ...base.overtime, manualBasis: 'APPROVED_HOURS' },
        };

        expect(describeRetroactiveChanges(manual, approved)).toHaveLength(1);
        expect(describeRetroactiveChanges(base, hiddenBasis)).toEqual([]);
    });

    it('ignores values of options that are switched off', () => {
        const hiddenTolerance: WeeklyPayrollPolicy = {
            ...base,
            dailyWage: { ...base.dailyWage, toleranceMinutes: 45 },
        };
        const hiddenBonus: WeeklyPayrollPolicy = {
            ...base,
            attendanceBonus: { ...base.attendanceBonus, defaultAmount: 9_000 },
        };
        const hiddenDirection: WeeklyPayrollPolicy = {
            ...base,
            rounding: { unit: 0, direction: 'UP' },
        };

        expect(describeRetroactiveChanges(base, hiddenTolerance)).toEqual([]);
        expect(describeRetroactiveChanges(base, hiddenBonus)).toEqual([]);
        expect(describeRetroactiveChanges(base, hiddenDirection)).toEqual([]);
    });

    it('gives a line for the rounding direction once the total is rounded', () => {
        const nearest: WeeklyPayrollPolicy = {
            ...base,
            rounding: { unit: 500, direction: 'NEAREST' },
        };
        const up: WeeklyPayrollPolicy = {
            ...nearest,
            rounding: { unit: 500, direction: 'UP' },
        };

        expect(describeRetroactiveChanges(nearest, up)).toEqual([
            'Aturan pembulatan berubah. Gaji minggu yang sudah dibayar ikut dihitung ulang.',
        ]);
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

    it('gives two lines when overtime hours and overtime source both change', () => {
        const changes = describeRetroactiveChanges(base, {
            ...base,
            overtime: {
                ...base.overtime,
                source: 'NONE',
                toleranceMinutes: 10,
            },
        });

        expect(changes).toHaveLength(2);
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

const sunday = (effectiveFrom: string): WeeklyPayrollPolicy => ({
    ...base,
    sundayWork: { mode: 'DOUBLE', effectiveFrom },
});

describe('Minggu 2x', () => {
    it('isi awal tanggal mulai = hari pertama minggu gajian berjalan', () => {
        expect(currentPayWeekStart({ weekStartDay: 1, cutoffs: [] }, '2026-12-23')).toBe('2026-12-21');
        expect(currentPayWeekStart({ weekStartDay: 5, cutoffs: [] }, '2026-12-23')).toBe('2026-12-18');
    });

    it('menolak 2x tanpa tanggal mulai', () => {
        const draft = toDraft({
            ...base,
            sundayWork: { mode: 'DOUBLE', effectiveFrom: null },
        });

        expect(policyFromDraft(draft)).toEqual({
            ok: false,
            error: 'Isi tanggal mulai upah 2x hari Minggu',
        });
    });

    it('dinyalakan lalu dimatikan lagi bukan perubahan', () => {
        const draft = toDraft({
            ...base,
            sundayWork: { mode: 'NORMAL', effectiveFrom: '2026-12-21' },
        });

        expect(isDraftChanged(draft, base)).toBe(false);
    });

    it('membuang tanggal mulai bila tidak dipakai', () => {
        const draft = toDraft({
            ...base,
            sundayWork: { mode: 'NORMAL', effectiveFrom: '2026-12-21' },
        });

        expect(policyFromDraft(draft)).toMatchObject({
            ok: true,
            policy: { sundayWork: { mode: 'NORMAL', effectiveFrom: null } },
        });
    });

    it.each([
        ['dinyalakan', base, sunday('2026-12-21'), '21 Des 2026'],
        ['dimatikan', sunday('2026-12-07'), base, '7 Des 2026'],
        [
            'digeser',
            sunday('2026-12-21'),
            sunday('2026-12-07'),
            '7 Des 2026',
        ],
    ])(
        'dampak mundur saat %s menyebut tanggalnya',
        (_label, saved, next, date) => {
            const lines = describeRetroactiveChanges(saved, next);

            expect(lines).toHaveLength(1);
            expect(lines[0]).toContain(`sejak ${date}`);
            expect(lines[0]).not.toContain('termasuk di minggu yang sudah');
        },
    );

    it('libur dihitung hadir termasuk perubahan premi hadir', () => {
        const next: WeeklyPayrollPolicy = {
            ...bonusPolicy,
            attendanceBonus: {
                ...bonusPolicy.attendanceBonus,
                holidayCountsAsPresent: true,
            },
        };

        expect(describeRetroactiveChanges(bonusPolicy, next)).toEqual([
            expect.stringContaining('premi hadir'),
        ]);
    });
});
