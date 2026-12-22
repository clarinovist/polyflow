import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    moduleGuard: vi.fn(),
    weekly: vi.fn(),
}));

vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/core/tenant', () => ({
    withTenantRoute: (handler: unknown) => handler,
}));
vi.mock('@/lib/modules/guard', () => ({
    requireModuleOrNextResponse: mocks.moduleGuard,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: {} }));
vi.mock('@/services/hrd/payroll-service', () => ({
    PayrollService: { getAllWeeklyPayrollByDate: mocks.weekly },
}));

import { endOfWeek, startOfWeek } from '@/services/hrd/week-range';
import { GET } from '../route';

/** Stand-in for the service under the default (Monday–Sunday) pay week. */
function weekOf(rows: unknown[] = []) {
    return async (_db: unknown, dateInWeek: Date) => ({
        weekStart: startOfWeek(dateInWeek),
        weekEnd: endOfWeek(dateInWeek),
        rows,
    });
}

function request(query = ''): NextRequest {
    return {
        nextUrl: new URL(`http://acme.localhost/api/hrd/payroll/export${query}`),
    } as unknown as NextRequest;
}

function sessionFor(role: string) {
    return { user: { id: 'u1', role, roles: [role] } };
}

const call = (query = '') =>
    (GET as unknown as (req: NextRequest) => Promise<Response>)(request(query));

beforeEach(() => {
    vi.resetAllMocks();
    mocks.moduleGuard.mockResolvedValue(null);
    mocks.weekly.mockImplementation(weekOf());
});

describe('payroll export access', () => {
    it('returns the module denial before checking the session', async () => {
        mocks.moduleGuard.mockResolvedValue(new Response('no module', { status: 403 }));
        const res = await call();
        expect(res.status).toBe(403);
        expect(mocks.auth).not.toHaveBeenCalled();
    });

    it('returns 401 without a session', async () => {
        mocks.auth.mockResolvedValue(null);
        const res = await call();
        expect(res.status).toBe(401);
        expect(mocks.weekly).not.toHaveBeenCalled();
    });

    it.each(['SALES', 'PRODUCTION', 'WAREHOUSE', 'EMPLOYEE'])(
        'returns 403 for role %s without reading data',
        async (role) => {
            mocks.auth.mockResolvedValue(sessionFor(role));
            const res = await call();
            expect(res.status).toBe(403);
            expect(mocks.weekly).not.toHaveBeenCalled();
        },
    );

    it.each(['ADMIN', 'FINANCE', 'HRD'])('allows role %s', async (role) => {
        mocks.auth.mockResolvedValue(sessionFor(role));
        const res = await call('');
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('text/csv');
    });

    it('keeps negative numbers numeric and neutralises formula names', async () => {
        mocks.auth.mockResolvedValue(sessionFor('HRD'));
        mocks.weekly.mockImplementation(
            weekOf([
                {
                    employeeCode: 'E1',
                    employeeName: '=cmd|calc',
                    payType: 'DAILY',
                    daysWorked: 5,
                    totalActualHours: 40,
                    totalKgPaid: 0,
                    totalKgUnpaid: 0,
                    totalDailyEarnings: 100,
                    totalOvertimeEarnings: 0,
                    totalPieceEarnings: 0,
                    totalEarnings: 100,
                    grossPay: 100,
                    attendanceBonus: 0,
                    roundingAdjustment: 0,
                    loanDeduction: 0,
                    bpjsDeduction: 150,
                    netPay: -50,
                    isBpjsWeek: true,
                },
            ]),
        );
        const body = await (await call('?date=2026-01-07')).text();
        const row = body.split('\n')[1];
        expect(row).toContain("'=cmd|calc");
        expect(row).toContain(',-50,');
    });

    it('appends premi hadir, pembulatan and kasbon, and reports the same Bruto as the screen', async () => {
        mocks.auth.mockResolvedValue(sessionFor('HRD'));
        mocks.weekly.mockImplementation(
            weekOf([
                {
                    employeeCode: 'E1',
                    employeeName: 'Budi',
                    payType: 'DAILY',
                    daysWorked: 3,
                    totalActualHours: 24,
                    totalKgPaid: 0,
                    totalKgUnpaid: 0,
                    totalDailyEarnings: 264200,
                    totalOvertimeEarnings: 0,
                    totalPieceEarnings: 0,
                    totalEarnings: 264200,
                    grossPay: 315000,
                    attendanceBonus: 50000,
                    roundingAdjustment: 800,
                    bpjsDeduction: 37500,
                    loanDeduction: 100000,
                    netPay: 177500,
                    isBpjsWeek: true,
                },
            ]),
        );

        const [header, row] = (await (await call('?date=2026-07-15')).text()).split('\n');

        expect(header).toBe(
            'Kode,Nama,Basis,Hadir,Jam,Kg dibayar,Kg exception,Daily,OT,Piece,Bruto,BPJS,Netto,Minggu BPJS,Premi Hadir,Pembulatan,Kasbon',
        );
        // Bruto 315000 = Daily 264200 + Premi Hadir 50000 + Pembulatan 800; Netto = Bruto − BPJS − Kasbon.
        expect(row).toBe('E1,Budi,Harian,3,24,0,0,264200,0,0,315000,37500,177500,Ya,50000,800,100000');
    });
});

describe('payroll export libur dibayar', () => {
    const row = (totalHolidayPay: number) => ({
        employeeCode: 'E1',
        employeeName: 'Budi',
        payType: 'DAILY',
        totalHolidayPay,
    });
    const linesFor = async (rows: unknown[]) => {
        mocks.auth.mockResolvedValue(sessionFor('HRD'));
        mocks.weekly.mockImplementation(weekOf(rows));
        return (await (await call('?date=2026-07-15')).text()).split('\n');
    };

    it('appends the column at the end when some row has paid holiday', async () => {
        const [header, first, second] = await linesFor([row(88000), row(0)]);

        expect(header.endsWith(',Kasbon,Libur Dibayar')).toBe(true);
        expect(first.endsWith(',88000')).toBe(true);
        expect(second.endsWith(',0')).toBe(true);
    });

    it('leaves the file unchanged without paid holiday', async () => {
        const [header] = await linesFor([row(0)]);

        expect(header.endsWith(',Kasbon')).toBe(true);
    });
});

describe('payroll export default week (WIB)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.auth.mockResolvedValue(sessionFor('HRD'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['Monday 05:00 WIB (Sunday 22:00Z)', '2026-07-13', '2026-07-12T22:00:00.000Z'],
        ['Monday 08:00 WIB', '2026-07-13', '2026-07-13T01:00:00.000Z'],
        ['Sunday 23:30 WIB', '2026-07-13', '2026-07-19T16:30:00.000Z'],
    ])('without date at %s starts the week on %s', async (_label, expected, now) => {
        vi.setSystemTime(new Date(now));

        const res = await call();

        // The route hands the service a date; the service derives the pay week.
        const dateInWeek = mocks.weekly.mock.calls[0][1] as Date;
        expect(startOfWeek(dateInWeek).toISOString().slice(0, 10)).toBe(expected);
        expect(res.headers.get('Content-Disposition')).toContain(`gaji-${expected}.csv`);
    });

    it('explicit date is unchanged', async () => {
        vi.setSystemTime(new Date('2026-07-12T22:00:00.000Z'));

        const res = await call('?date=2026-07-01');

        const dateInWeek = mocks.weekly.mock.calls[0][1] as Date;
        expect(dateInWeek.toISOString().slice(0, 10)).toBe('2026-07-01');
        expect(res.headers.get('Content-Disposition')).toContain('gaji-2026-06-29.csv');
    });
});
