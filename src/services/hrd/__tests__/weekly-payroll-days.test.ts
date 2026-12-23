import { describe, expect, it } from 'vitest';
import {
    buildWeeklyDays,
    type BuildWeeklyDaysInput,
    type WeeklyDayRecordInput,
} from '../weekly-payroll-days';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
/** Jam WIB pada tanggal tertentu. */
const wib = (date: string, time: string) => new Date(`${date}T${time}:00+07:00`);

function record(
    overrides: Partial<WeeklyDayRecordInput> & { workDate: Date },
): WeeklyDayRecordInput {
    return {
        status: 'PRESENT',
        clockInAt: null,
        isOvertimeShift: false,
        shiftStartTime: '07:00',
        actualHours: 8,
        dailyWage: 88000,
        overtimePay: 0,
        ...overrides,
    };
}

function build(overrides: Partial<BuildWeeklyDaysInput> = {}) {
    return buildWeeklyDays({
        weekStart: utc('2026-12-14'),
        weekEnd: new Date('2026-12-20T23:59:59.999Z'),
        today: utc('2026-12-17'),
        joinDate: null,
        records: [],
        leaves: [],
        pieceLines: [],
        lateGraceMinutes: 0,
        isPiece: false,
        ...overrides,
    });
}

const byDate = (days: ReturnType<typeof build>, date: string) => {
    const day = days.find((d) => d.date === date);
    if (!day) throw new Error(`no day ${date}`);
    return day;
};

describe('buildWeeklyDays', () => {
    it('returns every date of the pay week in order', () => {
        expect(build().map((d) => d.date)).toEqual([
            '2026-12-14',
            '2026-12-15',
            '2026-12-16',
            '2026-12-17',
            '2026-12-18',
            '2026-12-19',
            '2026-12-20',
        ]);
    });

    it('follows a week that does not start on Monday', () => {
        const days = build({
            weekStart: utc('2026-12-11'),
            weekEnd: new Date('2026-12-17T23:59:59.999Z'),
        });
        expect(days).toHaveLength(7);
        expect(days[0].date).toBe('2026-12-11');
        expect(days[6].date).toBe('2026-12-17');
    });

    it('marks days without a record as NO_RECORD up to today and UPCOMING after', () => {
        const days = build();
        expect(byDate(days, '2026-12-17').status).toBe('NO_RECORD');
        expect(byDate(days, '2026-12-18').status).toBe('UPCOMING');
        expect(byDate(days, '2026-12-14')).toMatchObject({
            status: 'NO_RECORD',
            amount: 0,
            actualHours: null,
            leaveTypes: [],
            isLate: false,
        });
    });

    it('does not count days before the join date as missing', () => {
        const days = build({ joinDate: utc('2026-12-16') });
        expect(byDate(days, '2026-12-15').status).toBe('UPCOMING');
        expect(byDate(days, '2026-12-16').status).toBe('NO_RECORD');
    });

    it('sums wage, overtime and hours of a present day', () => {
        const day = byDate(
            build({
                records: [
                    record({
                        workDate: utc('2026-12-14'),
                        actualHours: 9,
                        overtimePay: 16500,
                    }),
                ],
            }),
            '2026-12-14',
        );
        expect(day).toMatchObject({
            status: 'PRESENT',
            actualHours: 9,
            dailyWage: 88000,
            overtimePay: 16500,
            pieceEarnings: 0,
            amount: 104500,
        });
    });

    it('merges two sessions on the same date into one day', () => {
        const day = byDate(
            build({
                records: [
                    record({ workDate: utc('2026-12-14') }),
                    record({
                        workDate: utc('2026-12-14'),
                        isOvertimeShift: true,
                        shiftStartTime: '15:00',
                        actualHours: 4,
                        dailyWage: 44000,
                    }),
                ],
            }),
            '2026-12-14',
        );
        expect(day.actualHours).toBe(12);
        expect(day.dailyWage).toBe(132000);
        expect(day.amount).toBe(132000);
    });

    it('flags a late clock-in using the grace minutes', () => {
        const late = record({
            workDate: utc('2026-12-14'),
            clockInAt: wib('2026-12-14', '07:10'),
        });
        expect(
            byDate(build({ records: [late] }), '2026-12-14').isLate,
        ).toBe(true);
        expect(
            byDate(
                build({ records: [late], lateGraceMinutes: 15 }),
                '2026-12-14',
            ).isLate,
        ).toBe(false);
    });

    it('never treats an extra (overtime) session as a late arrival', () => {
        const days = build({
            records: [
                record({
                    workDate: utc('2026-12-14'),
                    clockInAt: wib('2026-12-14', '06:55'),
                }),
                record({
                    workDate: utc('2026-12-14'),
                    isOvertimeShift: true,
                    shiftStartTime: '15:00',
                    clockInAt: wib('2026-12-14', '15:40'),
                }),
            ],
        });
        expect(byDate(days, '2026-12-14').isLate).toBe(false);
    });

    it('cannot judge lateness without a clock-in or a shift start', () => {
        const days = build({
            records: [
                record({ workDate: utc('2026-12-14'), clockInAt: null }),
                record({
                    workDate: utc('2026-12-15'),
                    clockInAt: wib('2026-12-15', '09:00'),
                    shiftStartTime: null,
                }),
            ],
        });
        expect(byDate(days, '2026-12-14').isLate).toBe(false);
        expect(byDate(days, '2026-12-15').isLate).toBe(false);
    });

    it('labels leave days by the approved leave that covers them', () => {
        const onLeave = (date: string) =>
            record({
                workDate: utc(date),
                status: 'ON_LEAVE',
                actualHours: null,
                dailyWage: 0,
            });
        const days = build({
            records: [
                onLeave('2026-12-14'),
                onLeave('2026-12-15'),
                onLeave('2026-12-16'),
            ],
            leaves: [
                {
                    type: 'SICK',
                    startDate: utc('2026-12-14'),
                    endDate: utc('2026-12-14'),
                },
                {
                    type: 'PERMISSION',
                    startDate: utc('2026-12-15'),
                    endDate: utc('2026-12-15'),
                },
            ],
        });
        expect(byDate(days, '2026-12-14')).toMatchObject({
            status: 'PAID_LEAVE',
            leaveTypes: ['SICK'],
            amount: 0,
        });
        expect(byDate(days, '2026-12-15')).toMatchObject({
            status: 'UNPAID_LEAVE',
            leaveTypes: ['PERMISSION'],
        });
        expect(byDate(days, '2026-12-16')).toMatchObject({
            status: 'LEAVE',
            leaveTypes: [],
        });
    });

    it('shows approved leave even when no attendance row was created for it', () => {
        const days = build({
            leaves: [
                {
                    type: 'ANNUAL',
                    startDate: utc('2026-12-18'),
                    endDate: utc('2026-12-19'),
                },
            ],
        });
        expect(byDate(days, '2026-12-18').status).toBe('PAID_LEAVE');
        expect(byDate(days, '2026-12-19').status).toBe('PAID_LEAVE');
    });

    it('prefers presence over leave on the same date', () => {
        const days = build({
            records: [record({ workDate: utc('2026-12-14') })],
            leaves: [
                {
                    type: 'PERMISSION',
                    startDate: utc('2026-12-14'),
                    endDate: utc('2026-12-14'),
                },
            ],
        });
        expect(byDate(days, '2026-12-14')).toMatchObject({
            status: 'PRESENT',
            leaveTypes: ['PERMISSION'],
            amount: 88000,
        });
    });

    it('marks an ABSENT record', () => {
        const days = build({
            records: [
                record({
                    workDate: utc('2026-12-14'),
                    status: 'ABSENT',
                    actualHours: null,
                    dailyWage: 0,
                }),
            ],
        });
        expect(byDate(days, '2026-12-14')).toMatchObject({
            status: 'ABSENT',
            actualHours: null,
            amount: 0,
        });
    });

    it('uses piece earnings as the day amount for piece workers', () => {
        const days = build({
            isPiece: true,
            records: [
                record({ workDate: utc('2026-12-14'), dailyWage: 0 }),
            ],
            pieceLines: [
                { date: '2026-12-14', earnings: 60000, quantityKg: 400, ratePerKg: 150 },
                { date: '2026-12-14', earnings: 15000.5, quantityKg: 100, ratePerKg: 150 },
                { date: '2026-12-15', earnings: 20000, quantityKg: 133, ratePerKg: 150 },
            ],
        });
        expect(byDate(days, '2026-12-14')).toMatchObject({
            status: 'PRESENT',
            pieceEarnings: 75000.5,
            amount: 75000.5,
        });
        expect(byDate(days, '2026-12-15')).toMatchObject({
            status: 'NO_RECORD',
            pieceEarnings: 20000,
            amount: 20000,
        });
    });

    it('sums the paid kg of one date, keeping four decimals, and 0 without output', () => {
        const days = build({
            isPiece: true,
            pieceLines: [
                { date: '2026-12-14', earnings: 30075, quantityKg: 200.5, ratePerKg: 150 },
                { date: '2026-12-14', earnings: 20145, quantityKg: 134.3, ratePerKg: 150 },
                { date: '2026-12-15', earnings: 150, quantityKg: 1.0025, ratePerKg: 150 },
                { date: '2026-12-15', earnings: 150, quantityKg: 1.0001, ratePerKg: 150 },
            ],
        });
        expect(byDate(days, '2026-12-14').pieceKg).toBe(334.8);
        expect(byDate(days, '2026-12-15').pieceKg).toBe(2.0026);
        expect(byDate(days, '2026-12-16').pieceKg).toBe(0);
    });

    const pieceRateOf = (
        pieceLines: BuildWeeklyDaysInput['pieceLines'],
    ) => byDate(build({ isPiece: true, pieceLines }), '2026-12-14').pieceRate;
    const paid = (quantityKg: number, ratePerKg: number, earnings: number) => ({
        date: '2026-12-14',
        quantityKg,
        ratePerKg,
        earnings,
    });

    it('reports the single rate when every paid line shares it and kg x rate matches', () => {
        expect(
            pieceRateOf([paid(200.5, 500, 100250), paid(134.3, 500, 67150)]),
        ).toBe(500);
    });

    it('reports no rate when the lines use different rates', () => {
        expect(
            pieceRateOf([paid(100, 400, 40000), paid(100, 500, 50000)]),
        ).toBeNull();
    });

    it('reports no rate when kg x rate does not give the day earnings', () => {
        // Hasil hitungan lama: tarif campuran yang dibulatkan.
        expect(pieceRateOf([paid(334.8, 410.39, 137400)])).toBeNull();
    });

    it('reports no rate on a day without paid kg', () => {
        expect(pieceRateOf([])).toBeNull();
    });

    it('does not mutate its inputs', () => {
        const records = Object.freeze([
            Object.freeze(record({ workDate: utc('2026-12-14') })),
        ]);
        expect(() => build({ records })).not.toThrow();
    });
});
