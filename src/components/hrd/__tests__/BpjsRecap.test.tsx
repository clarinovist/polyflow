// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBpjsRecap } from '@/actions/hrd/bpjs-recap';
import { BpjsRecap } from '../BpjsRecap';

vi.mock('@/actions/hrd/bpjs-recap', () => ({ getBpjsRecap: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function recap(bpjsTiming: string, source: string) {
    return {
        success: true,
        data: {
            year: 2026,
            month: 12,
            bpjsTiming,
            bpjsWeekStart: '2026-12-28T00:00:00.000Z',
            bpjsWeekEnd: '2027-01-03T23:59:59.999Z',
            rows: [
                {
                    employeeId: 'e-1',
                    employeeCode: 'EMP-1',
                    employeeName: 'Fiktif Satu',
                    payType: 'DAILY',
                    status: 'ACTIVE',
                    bpjsKesehatanNo: null,
                    bpjsKetenagakerjaanNo: null,
                    employeeDeductionMaster: 100000,
                    employerCostMaster: 200000,
                    actualDeducted: 100000,
                    source,
                },
            ],
            totals: {
                participants: 1,
                sumEmployeeDeductionMaster: 100000,
                sumEmployerCostMaster: 200000,
                sumActualDeducted: 100000,
            },
        },
    } as never;
}

afterEach(cleanup);

describe('BpjsRecap weekly deduction wording', () => {
    beforeEach(() => vi.resetAllMocks());

    it('names the month-end pay week under the default timing', async () => {
        vi.mocked(getBpjsRecap).mockResolvedValue(
            recap('MONTH_END_WEEK', 'WEEKLY_LAST'),
        );

        render(<BpjsRecap />);

        await waitFor(() => expect(screen.getByText('Minggu akhir')).toBeTruthy());
        expect(
            screen.getByText(
                /Minggu potong BPJS karyawan harian\/borongan: 28 Des 2026 – 03 Jan 2027/,
            ),
        ).toBeTruthy();
        expect(
            screen.getByText(/di minggu yang memuat akhir bulan/),
        ).toBeTruthy();
    });

    it('says the deduction is split when the tenant deducts every week', async () => {
        vi.mocked(getBpjsRecap).mockResolvedValue(
            recap('EVERY_WEEK', 'WEEKLY_SPLIT'),
        );

        render(<BpjsRecap />);

        await waitFor(() =>
            expect(screen.getByText('Dicicil mingguan')).toBeTruthy(),
        );
        expect(
            screen.getByText(
                /dicicil seperempat tiap minggu gajian, empat kali sebulan/,
            ),
        ).toBeTruthy();
        expect(screen.queryByText(/Minggu potong BPJS/)).toBeNull();
        expect(screen.queryByText(/di minggu yang memuat akhir bulan/)).toBeNull();
    });
});
