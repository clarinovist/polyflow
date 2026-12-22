import { NextRequest } from 'next/server';
import { auth } from '@/auth';
import { withTenantRoute } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { PayrollService } from '@/services/hrd/payroll-service';
import { resolveDateInWeek } from '@/services/hrd/week-range';
import { requireModuleOrNextResponse } from '@/lib/modules/guard';
import { todayWibDateString } from '@/services/hrd/shift-window';
import { csvRow } from '@/lib/hrd/csv';
import { denyUnlessRoles, HRD_FINANCE_ROLES } from '@/lib/hrd/export-guard';

export const GET = withTenantRoute(async (req: NextRequest) => {
    const denied = await requireModuleOrNextResponse('HRD');
    if (denied) return denied;

    const session = await auth();
    if (!session?.user) return new Response('Unauthorized', { status: 401 });
    const forbidden = denyUnlessRoles(session.user, HRD_FINANCE_ROLES);
    if (forbidden) return forbidden;

    // Minggu gajian dan aturan hitungnya mengikuti aturan tenant.
    const { weekStart, rows } = await PayrollService.getAllWeeklyPayrollByDate(
        prisma,
        resolveDateInWeek(
            req.nextUrl.searchParams.get('date'),
            todayWibDateString(),
        ),
    );

    // Libur dibayar sudah termasuk di Daily; kolomnya hanya ada bila terpakai.
    const hasHolidayPay = rows.some((r) => r.totalHolidayPay > 0);
    const header = [
        'Kode',
        'Nama',
        'Basis',
        'Hadir',
        'Jam',
        'Kg dibayar',
        'Kg exception',
        'Daily',
        'OT',
        'Piece',
        'Bruto',
        'BPJS',
        'Netto',
        'Minggu BPJS',
        // Kolom baru selalu di akhir supaya posisi kolom lama tidak bergeser.
        // Bruto = Daily + OT (atau Piece) + Premi Hadir + Pembulatan, sama dengan
        // kolom Bruto di layar; Netto = Bruto − BPJS − Kasbon.
        'Premi Hadir',
        'Pembulatan',
        'Kasbon',
        ...(hasHolidayPay ? ['Libur Dibayar'] : []),
    ];
    const lines = rows.map((r) =>
        csvRow([
            r.employeeCode,
            r.employeeName,
            r.payType === 'PIECE'
                ? 'Borongan'
                : r.payType === 'MONTHLY'
                  ? 'Bulanan'
                  : 'Harian',
            r.daysWorked,
            r.totalActualHours,
            r.totalKgPaid,
            r.totalKgUnpaid,
            r.totalDailyEarnings,
            r.totalOvertimeEarnings,
            r.totalPieceEarnings,
            r.grossPay,
            r.bpjsDeduction,
            r.netPay,
            r.isBpjsWeek ? 'Ya' : 'Tidak',
            r.attendanceBonus,
            r.roundingAdjustment,
            r.loanDeduction,
            ...(hasHolidayPay ? [r.totalHolidayPay] : []),
        ]),
    );
    const csv = [header.join(','), ...lines].join('\n');

    const slug = weekStart.toISOString().slice(0, 10);
    return new Response(csv, {
        status: 200,
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="gaji-${slug}.csv"`,
        },
    });
});
