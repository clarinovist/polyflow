import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEEKLY_PAYROLL_POLICY,
    type AttendanceBonusDayInput,
    type WeeklyPayrollPolicy,
} from '../weekly-payroll-policy';
import {
    settleWeeklyPay,
    type WeeklySettlementInput,
} from '../weekly-payroll-settlement';

const utc = (iso: string) => new Date(iso + 'T00:00:00.000Z');
const endOfDay = (iso: string) => new Date(iso + 'T23:59:59.999Z');
const MID_MONTH = {
    weekStart: utc('2026-07-13'),
    weekEnd: endOfDay('2026-07-19'),
};
const MONTH_END = {
    weekStart: utc('2026-07-27'),
    weekEnd: endOfDay('2026-08-02'),
};

const presentDays = (n: number): AttendanceBonusDayInput[] =>
    Array.from({ length: n }, () => ({
        date: '2026-07-13',
        status: 'PRESENT',
        isLate: false,
    }));

function policyWith(
    overrides: Partial<WeeklyPayrollPolicy>,
): WeeklyPayrollPolicy {
    return { ...DEFAULT_WEEKLY_PAYROLL_POLICY, ...overrides };
}

const bonusOn = (minDaysPresent: number) => ({
    enabled: true,
    defaultAmount: 50000,
    minDaysPresent,
    leaveRule: 'STRICT' as const,
    lateForfeits: false,
    holidayCountsAsPresent: false,
});

function settle(overrides: Partial<WeeklySettlementInput> = {}) {
    return settleWeeklyPay({
        policy: DEFAULT_WEEKLY_PAYROLL_POLICY,
        payType: 'DAILY',
        workEarnings: 264000,
        days: presentDays(3),
        bonusRecipient: null,
        isBpjsParticipant: false,
        monthlyBpjsDeduction: 0,
        loanDeduction: 0,
        ...MID_MONTH,
        ...overrides,
    });
}

describe('settleWeeklyPay', () => {
    it('with the default rules the net pay is just the work earnings', () => {
        expect(settle()).toEqual({
            attendanceBonus: 0,
            attendanceBonusStatus: 'DISABLED',
            grossPay: 264000,
            roundingAdjustment: 0,
            loanDeduction: 0,
            bpjsDeduction: 0,
            isBpjsWeek: false,
            netPay: 264000,
        });
    });

    it('with the default rules BPJS is deducted in full in the month-end week', () => {
        const result = settle({
            isBpjsParticipant: true,
            monthlyBpjsDeduction: 150000,
            workEarnings: 500000,
            ...MONTH_END,
        });
        expect(result.bpjsDeduction).toBe(150000);
        expect(result.isBpjsWeek).toBe(true);
        expect(result.netPay).toBe(350000);
    });

    it('reproduces the sample slip: 3 × 88.000 + premi 50.000 = 314.000', () => {
        const result = settle({
            policy: policyWith({
                attendanceBonus: bonusOn(3),
                rounding: { unit: 1000, direction: 'NEAREST' },
            }),
            bonusRecipient: { amount: null },
        });
        expect(result).toMatchObject({
            attendanceBonus: 50000,
            attendanceBonusStatus: 'EARNED',
            grossPay: 314000,
            roundingAdjustment: 0,
            loanDeduction: 0,
            netPay: 314000,
        });
    });

    it('rounds the total after the bonus and before the deductions', () => {
        const result = settle({
            policy: policyWith({
                attendanceBonus: bonusOn(3),
                bpjs: { timing: 'EVERY_WEEK' },
                rounding: { unit: 1000, direction: 'UP' },
            }),
            workEarnings: 264200,
            bonusRecipient: { amount: null },
            isBpjsParticipant: true,
            monthlyBpjsDeduction: 150000,
        });
        expect(result.grossPay).toBe(315000);
        expect(result.roundingAdjustment).toBe(800);
        expect(result.bpjsDeduction).toBe(37500);
        expect(result.netPay).toBe(277500);
    });

    it('keeps netPay = work + bonus + rounding − BPJS', () => {
        const result = settle({
            policy: policyWith({
                attendanceBonus: bonusOn(3),
                rounding: { unit: 500, direction: 'DOWN' },
            }),
            workEarnings: 263999.5,
            bonusRecipient: { amount: 12345 },
            isBpjsParticipant: true,
            monthlyBpjsDeduction: 20000.25,
            ...MONTH_END,
        });
        expect(result.grossPay).toBe(276000);
        expect(result.roundingAdjustment).toBe(-344.5);
        expect(result.netPay).toBe(255999.75);
        expect(result.netPay).toBe(
            263999.5 +
                result.attendanceBonus +
                result.roundingAdjustment -
                result.bpjsDeduction,
        );
    });

    it('does not deduct BPJS from a non-participant but still marks the BPJS week', () => {
        const result = settle({
            isBpjsParticipant: false,
            monthlyBpjsDeduction: 150000,
            ...MONTH_END,
        });
        expect(result.bpjsDeduction).toBe(0);
        expect(result.isBpjsWeek).toBe(true);
        expect(result.netPay).toBe(264000);
    });

    it('applies none of the money rules to a monthly employee', () => {
        const result = settle({
            policy: policyWith({
                attendanceBonus: bonusOn(1),
                bpjs: { timing: 'EVERY_WEEK' },
                rounding: { unit: 1000, direction: 'UP' },
            }),
            payType: 'MONTHLY',
            workEarnings: 264200,
            bonusRecipient: { amount: 50000 },
            isBpjsParticipant: true,
            monthlyBpjsDeduction: 150000,
        });
        expect(result).toMatchObject({
            attendanceBonus: 0,
            attendanceBonusStatus: 'NOT_RECIPIENT',
            grossPay: 264200,
            roundingAdjustment: 0,
            loanDeduction: 0,
            bpjsDeduction: 0,
            netPay: 264200,
        });
    });

    it('gives a piece worker the bonus, rounding and BPJS', () => {
        const result = settle({
            policy: policyWith({
                attendanceBonus: bonusOn(3),
                rounding: { unit: 1000, direction: 'NEAREST' },
            }),
            payType: 'PIECE',
            workEarnings: 300400,
            bonusRecipient: { amount: null },
            isBpjsParticipant: true,
            monthlyBpjsDeduction: 100000,
            ...MONTH_END,
        });
        expect(result.grossPay).toBe(350000);
        expect(result.netPay).toBe(250000);
    });

    it('is not thrown off by floating point noise', () => {
        expect(settle({ workEarnings: 0.1 + 0.2 }).netPay).toBe(0.3);
    });

    it('subtracts the recorded kasbon like the HRD sample slip', () => {
        expect(
            settle({ workEarnings: 314000, loanDeduction: 100000 }),
        ).toMatchObject({
            grossPay: 314000,
            loanDeduction: 100000,
            netPay: 214000,
        });
    });

    it('shows a deduction larger than the pay instead of hiding it', () => {
        expect(
            settle({ workEarnings: 50000, loanDeduction: 80000 }).netPay,
        ).toBe(-30000);
    });

    it('leaves monthly employees to their monthly payslip', () => {
        expect(
            settle({
                payType: 'MONTHLY',
                workEarnings: 0,
                loanDeduction: 100000,
            }),
        ).toMatchObject({ loanDeduction: 0, netPay: 0 });
    });
});
