// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    WeeklyPayslipRow,
    WeeklyPayslipView,
} from '@/services/hrd/weekly-payslip-view';
import { WeeklyPayslipPrintView } from '../WeeklyPayslipPrintView';

function dayRow(
    date: string,
    overrides: Partial<WeeklyPayslipRow> = {},
): WeeklyPayslipRow {
    return {
        date,
        hasWage: true,
        note: null,
        isLate: false,
        dailyWage: 88000,
        overtimePay: 0,
        amount: 88000,
        quantityKg: null,
        ratePerKg: null,
        ...overrides,
    };
}

/** Contoh slip dari HRD: tiga hari @88.000 + premi hadir 50.000 = 314.000. */
function slip(overrides: Partial<WeeklyPayslipView> = {}): WeeklyPayslipView {
    return {
        employeeId: 'e-1',
        employeeName: 'Fiktif Satu',
        employeeCode: 'EMP-1',
        payType: 'DAILY',
        weekStart: '2026-12-14',
        weekEnd: '2026-12-20',
        rows: [
            dayRow('2026-12-14'),
            dayRow('2026-12-15'),
            dayRow('2026-12-16'),
        ],
        attendanceBonus: { amount: 50000, note: null },
        total: 314000,
        roundedTotal: 314000,
        bpjsDeduction: 0,
        loanDeduction: 0,
        loanBalance: null,
        isLoanDeductionPending: false,
        netPay: 314000,
        totalKg: null,
        ...overrides,
    };
}

function renderSlips(slips: WeeklyPayslipView[], isRoundingOn = false) {
    render(
        <WeeklyPayslipPrintView
            slips={slips}
            isRoundingOn={isRoundingOn}
            backHref="/hrd/payroll?date=2026-12-14"
        />,
    );
}

const lineOf = (label: string) => screen.getByText(label).parentElement!;

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('WeeklyPayslipPrintView', () => {
    it('lays out the HRD sample slip', () => {
        renderSlips([slip()]);
        const card = screen.getByRole('article', {
            name: 'Slip gaji Fiktif Satu',
        });

        expect(
            within(card)
                .getAllByRole('columnheader')
                .map((th) => th.textContent),
        ).toEqual(['Hari', 'Tanggal', 'Per hari', 'Lembur', 'Nominal']);
        expect(within(card).getByText('Senin')).toBeTruthy();
        expect(within(card).getByText('14/12/2026')).toBeTruthy();
        // Tiga hari: kolom Per hari dan Nominal masing-masing 88.000.
        expect(within(card).getAllByText('88.000')).toHaveLength(6);
        expect(
            within(card).getByText('PREMI HADIR').closest('tr')?.textContent,
        ).toContain('50.000');
        expect(
            within(card).getByText('Total').closest('tr')?.textContent,
        ).toContain('314.000');
        expect(lineOf('Gaji yang diterima').textContent).toContain(
            'Rp 314.000',
        );
        expect(within(card).getByText(/14 Des 2026 – 20 Des 2026/)).toBeTruthy();
    });

    it('shows the leave or absence label instead of a wage', () => {
        renderSlips([
            slip({
                rows: [
                    dayRow('2026-12-14'),
                    dayRow('2026-12-15', {
                        hasWage: false,
                        note: 'Izin',
                        dailyWage: 0,
                        amount: 0,
                    }),
                    dayRow('2026-12-16', {
                        hasWage: false,
                        note: 'Alpa',
                        dailyWage: 0,
                        amount: 0,
                    }),
                ],
            }),
        ]);

        expect(screen.getByText('Izin').closest('tr')?.textContent).toContain(
            'Selasa',
        );
        expect(screen.getByText('Alpa').closest('tr')?.textContent).toContain(
            'Rabu',
        );
        expect(screen.getAllByText('88.000')).toHaveLength(2);
    });

    it('prints "Tanpa keterangan" across the wage columns for a day without a record', () => {
        renderSlips([
            slip({
                rows: [
                    dayRow('2026-12-14', {
                        hasWage: false,
                        note: 'Tanpa keterangan',
                        dailyWage: 0,
                        amount: 0,
                    }),
                ],
            }),
        ]);

        const cell = screen.getByText('Tanpa keterangan');
        expect(cell.closest('tr')?.textContent).toContain('Senin');
        expect(cell.getAttribute('colspan')).toBe('2');
    });

    it('prints the wage of a day that earned money without being a present day', () => {
        renderSlips([
            slip({
                payType: 'PIECE',
                rows: [
                    dayRow('2026-12-14', {
                        hasWage: true,
                        note: 'Alpa',
                        dailyWage: 75000,
                        amount: 75000,
                        quantityKg: 500,
                    }),
                ],
            }),
        ]);

        const row = screen.getByText('Senin').closest('tr')!;
        // Borongan: nominal hanya sekali, kolom Per hari tidak dicetak.
        expect(within(row).getAllByText('75.000')).toHaveLength(1);
        expect(within(row).getByText('500')).toBeTruthy();
        // Catatan kecil di bawah nama hari, bukan sel keterangan.
        expect(within(row).getByText('Alpa').getAttribute('colspan')).toBeNull();
    });

    it('prints kg, rate and nominal columns for a piece worker, with the total kg', () => {
        renderSlips([
            slip({
                payType: 'PIECE',
                rows: [
                    dayRow('2026-12-14', {
                        isLate: true,
                        dailyWage: 50220,
                        amount: 50220,
                        quantityKg: 334.8,
                        ratePerKg: 500,
                    }),
                    dayRow('2026-12-15', {
                        hasWage: false,
                        note: 'Tanpa keterangan',
                        dailyWage: 0,
                        amount: 0,
                        quantityKg: 0,
                    }),
                ],
                total: 100220,
                totalKg: 1234.5678,
            }),
        ]);

        expect(
            screen.getAllByRole('columnheader').map((th) => th.textContent),
        ).toEqual(['Hari', 'Tanggal', 'Kg', 'Tarif', 'Nominal']);
        const cellsOf = (text: string) =>
            Array.from(screen.getByText(text).closest('tr')!.cells);
        expect(cellsOf('Senin').map((td) => td.textContent)).toEqual([
            'Senin (telat)',
            '14/12/2026',
            '334,8',
            '500',
            '50.220',
        ]);
        expect(cellsOf('Selasa').map((td) => td.textContent)).toEqual([
            'Selasa',
            '15/12/2026',
            'Tanpa keterangan',
            '0',
        ]);
        expect(
            screen.getByText('Tanpa keterangan').getAttribute('colspan'),
        ).toBe('2');
        expect(
            cellsOf('PREMI HADIR').map((td) => [td.colSpan, td.textContent]),
        ).toEqual([
            [4, 'PREMI HADIR'],
            [1, '50.000'],
        ]);
        expect(
            cellsOf('Total').map((td) => [td.colSpan, td.textContent]),
        ).toEqual([
            [2, 'Total'],
            [1, '1.234,5678'],
            [1, ''],
            [1, '100.220'],
        ]);
    });

    it('prints a dash when a paid piece day has no single rate', () => {
        renderSlips([
            slip({
                payType: 'PIECE',
                rows: [
                    dayRow('2026-12-14', {
                        amount: 137400,
                        quantityKg: 334.8,
                        ratePerKg: null,
                    }),
                ],
                totalKg: 334.8,
            }),
        ]);

        const row = screen.getByText('Senin').closest('tr')!;
        expect(Array.from(row.cells).map((td) => td.textContent)).toEqual([
            'Senin',
            '14/12/2026',
            '334,8',
            '–',
            '137.400',
        ]);
    });

    it('spans the empty-week line over the five piece columns', () => {
        renderSlips([slip({ payType: 'PIECE', rows: [], totalKg: 0 })]);

        expect(
            screen
                .getByText('Tidak ada catatan kehadiran')
                .getAttribute('colspan'),
        ).toBe('5');
    });

    it('marks a late day and explains why the premi was not earned', () => {
        renderSlips([
            slip({
                rows: [dayRow('2026-12-14', { isLate: true })],
                attendanceBonus: { amount: 0, note: 'Hangus karena telat' },
            }),
        ]);

        expect(screen.getByText('(telat)')).toBeTruthy();
        expect(
            screen.getByText('PREMI HADIR').closest('tr')?.textContent,
        ).toContain('Hangus karena telat');
    });

    it('leaves the premi line out for an employee who is not a recipient', () => {
        renderSlips([slip({ attendanceBonus: null, total: 264000 })]);

        expect(screen.queryByText('PREMI HADIR')).toBeNull();
    });

    it('explains a present day that has no clock-out yet', () => {
        renderSlips([
            slip({
                rows: [
                    dayRow('2026-12-14', {
                        note: 'Absen pulang belum tercatat',
                        dailyWage: 0,
                        amount: 0,
                    }),
                ],
            }),
        ]);

        expect(screen.getByText('Absen pulang belum tercatat')).toBeTruthy();
    });

    it('prints the rounding line only when the rounding rule is on', () => {
        renderSlips([slip({ total: 313600, roundedTotal: 314000 })]);
        expect(screen.queryByText('Pembulatan')).toBeNull();
        cleanup();

        renderSlips([slip({ total: 313600, roundedTotal: 314000 })], true);
        expect(lineOf('Pembulatan').textContent).toContain('314.000');
        expect(
            screen.getByText('Total').closest('tr')?.textContent,
        ).toContain('313.600');
    });

    it('prints the BPJS deduction, or a dash when there is none', () => {
        renderSlips([slip()]);
        expect(lineOf('Pot. BPJS').textContent).toContain('–');
        cleanup();

        renderSlips([slip({ bpjsDeduction: 25000, netPay: 289000 })]);
        expect(lineOf('Pot. BPJS').textContent).toContain('25.000');
        expect(lineOf('Gaji yang diterima').textContent).toContain(
            'Rp 289.000',
        );
    });

    it('still prints a BPJS amount stored below zero, so the slip adds up', () => {
        renderSlips([slip({ bpjsDeduction: -5000, netPay: 319000 })]);

        expect(lineOf('Pot. BPJS').textContent).toContain('-5.000');
        expect(lineOf('Gaji yang diterima').textContent).toContain(
            'Rp 319.000',
        );
    });

    it('prints one card per employee and counts them', () => {
        renderSlips([
            slip(),
            slip({ employeeId: 'e-2', employeeName: 'Fiktif Dua' }),
        ]);

        expect(screen.getAllByRole('article')).toHaveLength(2);
        expect(screen.getByText('2 slip')).toBeTruthy();
        expect(
            screen
                .getByRole('link', { name: 'Kembali ke Gaji Mingguan' })
                .getAttribute('href'),
        ).toBe('/hrd/payroll?date=2026-12-14');
    });

    it('gives a longer pay period more room: six slips per sheet', () => {
        const rows = Array.from({ length: 8 }, (_, index) =>
            dayRow('2027-01-0' + (index + 1)),
        );
        renderSlips(
            Array.from({ length: 7 }, (_, index) =>
                slip({ employeeId: 'e-' + index, rows }),
            ),
        );

        const pages = document.querySelectorAll('.weekly-slip-page-long');
        expect(
            Array.from(pages).map(
                (page) => page.querySelectorAll('article').length,
            ),
        ).toEqual([6, 1]);
    });

    it('groups nine slips per F4 sheet without dropping any', () => {
        renderSlips(
            Array.from({ length: 10 }, (_, index) =>
                slip({
                    employeeId: 'e-' + index,
                    employeeName: 'Fiktif ' + index,
                }),
            ),
        );

        const pages = document.querySelectorAll('.weekly-slip-page');
        expect(
            Array.from(pages).map(
                (page) => page.querySelectorAll('article').length,
            ),
        ).toEqual([9, 1]);
        expect(screen.getAllByRole('article')).toHaveLength(10);
        expect(screen.getByText('10 slip')).toBeTruthy();
    });

    it('opens the print dialog on demand', () => {
        const print = vi.fn();
        vi.stubGlobal('print', print);
        renderSlips([slip()]);

        fireEvent.click(screen.getByRole('button', { name: 'Cetak' }));

        expect(print).toHaveBeenCalledTimes(1);
        vi.unstubAllGlobals();
    });

    it('says so when there is no slip and disables printing', () => {
        renderSlips([]);

        expect(screen.getByText('Tidak ada slip untuk minggu ini.')).toBeTruthy();
        expect(
            (screen.getByRole('button', { name: 'Cetak' }) as HTMLButtonElement)
                .disabled,
        ).toBe(true);
    });

    it('prints the kasbon deduction between BPJS and take-home pay, with the balance left', () => {
        render(
            <WeeklyPayslipPrintView
                slips={[
                    slip({
                        loanDeduction: 100000,
                        netPay: 214000,
                        loanBalance: 400000,
                    }),
                ]}
                isRoundingOn={false}
                backHref="/hrd/payroll"
            />,
        );

        const text = screen.getByRole('article').textContent ?? '';
        expect(text).toMatch(
            /Pot\. BPJS.*Pot\. Kasbon100\.000.*Gaji yang diterimaRp 214\.000.*Sisa kasbon400\.000/,
        );
        expect(screen.queryByText(/belum dicatat/)).toBeNull();
    });

    it('prints a dash and no balance without a kasbon', () => {
        render(
            <WeeklyPayslipPrintView
                slips={[slip()]}
                isRoundingOn={false}
                backHref="/hrd/payroll"
            />,
        );

        const text = screen.getByRole('article').textContent ?? '';
        expect(text).toContain('Pot. Kasbon–');
        expect(text).not.toContain('Sisa kasbon');
    });

    it('names employees whose kasbon is not recorded yet, outside the printed area', () => {
        render(
            <WeeklyPayslipPrintView
                slips={[
                    slip({
                        employeeName: 'Fiktif Kasbon',
                        loanBalance: 500000,
                        isLoanDeductionPending: true,
                    }),
                ]}
                isRoundingOn={false}
                backHref="/hrd/payroll"
            />,
        );

        const notice = screen.getByRole('status');
        expect(notice.textContent).toContain('Fiktif Kasbon');
        expect(notice.className).toContain('weekly-slip-toolbar');
    });
});
