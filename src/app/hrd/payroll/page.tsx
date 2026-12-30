import Link from 'next/link';
import { Download, Printer } from 'lucide-react';
import { getAllWeeklyPayroll } from '@/actions/hrd/payroll';
import { getWeeklyLoanDeductionAccess } from '@/actions/hrd/weekly-loan-deductions';
import { UrlWeekPicker } from '@/components/common/url-week-picker';
import { weekLabel } from '@/components/hrd/attendance/attendance-format';
import {
    IncompleteDaysBadge,
    IncompleteDaysSummaryNotice,
} from '@/components/hrd/IncompleteDaysNotice';
import { formatIdr, formatSignedIdr } from '@/components/hrd/payslipFormat';
import { toLoanDeductionEntries } from '@/components/hrd/weekly-loans/loan-deduction-draft';
import { WeeklyLoanDeductions } from '@/components/hrd/weekly-loans/WeeklyLoanDeductions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import type { WeeklyPayroll } from '@/services/hrd/payroll-service';
import { todayWibDateString } from '@/services/hrd/shift-window';
import {
    DEFAULT_WEEK_START_DAY,
    endOfWeek,
    parseIsoDateParam,
    startOfWeek,
} from '@/services/hrd/week-range';
import {
    describeAttendanceBonusShortfall,
    describeBpjsTiming,
    describePeriodCutoff,
    describeWeeklyPayrollPolicy,
    type BpjsTiming,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import { hasWeeklyPayslip } from '@/services/hrd/weekly-payslip-view';

const RULES_HREF = '/hrd/payroll/rules';
const CUTOFF_HREF = `${RULES_HREF}#cutoff-khusus`;
const SLIPS_HREF = '/hrd/payroll/slips';
/** Kolom tetap; premi hadir, pembulatan, dan kasbon ditambahkan bila dipakai. */
const BASE_COLUMN_COUNT = 14;

/** Keterangan kolom BPJS di minggu yang tidak dipotong. */
const BPJS_OFF_WEEK_LABELS: Record<BpjsTiming, string> = {
    MONTH_END_WEEK: 'bukan minggu akhir',
    SECOND_WEEK: 'bukan minggu kedua',
    EVERY_WEEK: 'minggu kelima',
};

const qtyFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

function formatQty(n: number) {
    return qtyFormat.format(n);
}

function sumOf(
    rows: readonly WeeklyPayroll[],
    pick: (row: WeeklyPayroll) => number,
): number {
    return rows.reduce((total, row) => total + pick(row), 0);
}

function payTypeLabel(payType: WeeklyPayroll['payType']): string {
    if (payType === 'PIECE') return 'Borongan';
    return payType === 'MONTHLY' ? 'Bulanan' : 'Harian';
}

interface ColumnFlags {
    hasBonus: boolean;
    hasRounding: boolean;
    hasLoan: boolean;
}

/** Libur dibayar sudah termasuk di kolom upah harian; ini hanya keterangannya. */
function HolidayPayNote({ amount }: { amount: number }) {
    if (!(amount > 0)) return null;
    return (
        <span className="block text-xs font-normal text-muted-foreground">
            termasuk Libur dibayar {formatIdr(amount)}
        </span>
    );
}

function BonusCell({ row }: { row: WeeklyPayroll }) {
    if (row.attendanceBonusStatus === 'EARNED') {
        return <>{formatIdr(row.attendanceBonus)}</>;
    }
    const reason = describeAttendanceBonusShortfall(row.attendanceBonusStatus);
    return (
        <span className="text-muted-foreground text-xs">{reason ?? '—'}</span>
    );
}

function BpjsCell({
    row,
    offWeekLabel,
}: {
    row: WeeklyPayroll;
    offWeekLabel: string;
}) {
    if (row.bpjsDeduction > 0) {
        return (
            <span className="text-red-600">
                -{formatIdr(row.bpjsDeduction)}
            </span>
        );
    }
    return row.isBpjsWeek ? (
        <span className="text-muted-foreground">—</span>
    ) : (
        <span className="text-muted-foreground text-xs">{offWeekLabel}</span>
    );
}

function LoanCell({ row }: { row: WeeklyPayroll }) {
    if (row.loanDeduction > 0) {
        return (
            <span className="text-red-600">
                -{formatIdr(row.loanDeduction)}
            </span>
        );
    }
    const isPending = row.loans.some((loan) => loan.suggested > 0);
    return (
        <span className="text-muted-foreground text-xs">
            {isPending ? 'belum dicatat' : '—'}
        </span>
    );
}

function PayrollRow({
    row,
    flags,
    offWeekLabel,
    weekDate,
}: {
    row: WeeklyPayroll;
    flags: ColumnFlags;
    offWeekLabel: string;
    weekDate: string;
}) {
    return (
        <tr className="border-t">
            <td className="p-3 font-mono text-xs">{row.employeeCode}</td>
            <td className="p-3">
                {row.employeeName}
                <IncompleteDaysBadge days={row.incompleteDays} />
            </td>
            <td className="p-3">
                <span
                    className={
                        row.payType === 'PIECE'
                            ? 'text-amber-600 font-medium'
                            : 'text-muted-foreground'
                    }
                >
                    {payTypeLabel(row.payType)}
                </span>
            </td>
            <td className="p-3 text-right">{row.daysWorked}</td>
            <td className="p-3 text-right">
                {formatQty(row.totalActualHours)}
            </td>
            <td className="p-3 text-right">{formatQty(row.totalKgPaid)}</td>
            <td className="p-3 text-right">
                {row.totalKgUnpaid > 0 ? (
                    <span className="text-red-600">
                        {formatQty(row.totalKgUnpaid)}
                    </span>
                ) : (
                    0
                )}
            </td>
            <td className="p-3 text-right">
                {formatIdr(row.totalDailyEarnings)}
                <HolidayPayNote amount={row.totalHolidayPay} />
            </td>
            <td className="p-3 text-right">
                {formatIdr(row.totalOvertimeEarnings)}
            </td>
            <td className="p-3 text-right">
                {formatIdr(row.totalPieceEarnings)}
            </td>
            {flags.hasBonus && (
                <td className="p-3 text-right">
                    <BonusCell row={row} />
                </td>
            )}
            {flags.hasRounding && (
                <td className="p-3 text-right">
                    {formatSignedIdr(row.roundingAdjustment)}
                </td>
            )}
            <td className="p-3 text-right">{formatIdr(row.grossPay)}</td>
            <td className="p-3 text-right">
                <BpjsCell row={row} offWeekLabel={offWeekLabel} />
            </td>
            {flags.hasLoan && (
                <td className="p-3 text-right">
                    <LoanCell row={row} />
                </td>
            )}
            <td className="p-3 text-right font-semibold">
                {formatIdr(row.netPay)}
            </td>
            <td className="p-3 text-right">
                {hasWeeklyPayslip(row) ? (
                    <Link
                        href={`${SLIPS_HREF}?date=${weekDate}&employeeId=${encodeURIComponent(row.employeeId)}`}
                        aria-label={`Cetak slip ${row.employeeName}`}
                        className="text-primary hover:underline"
                    >
                        Slip
                    </Link>
                ) : (
                    <span className="text-muted-foreground">—</span>
                )}
            </td>
        </tr>
    );
}

function TotalsRow({
    rows,
    flags,
}: {
    rows: readonly WeeklyPayroll[];
    flags: ColumnFlags;
}) {
    const kgUnpaid = sumOf(rows, (r) => r.totalKgUnpaid);
    const bpjs = sumOf(rows, (r) => r.bpjsDeduction);
    const loans = sumOf(rows, (r) => r.loanDeduction);
    return (
        <tr className="border-t-2 bg-muted/30 font-semibold">
            <td className="p-3" colSpan={3}>
                Total ({rows.length} karyawan)
            </td>
            <td className="p-3 text-right">
                {sumOf(rows, (r) => r.daysWorked)}
            </td>
            <td className="p-3 text-right">
                {formatQty(sumOf(rows, (r) => r.totalActualHours))}
            </td>
            <td className="p-3 text-right">
                {formatQty(sumOf(rows, (r) => r.totalKgPaid))}
            </td>
            <td className="p-3 text-right">
                {kgUnpaid > 0 ? (
                    <span className="text-red-600">{formatQty(kgUnpaid)}</span>
                ) : (
                    0
                )}
            </td>
            <td className="p-3 text-right">
                {formatIdr(sumOf(rows, (r) => r.totalDailyEarnings))}
                <HolidayPayNote
                    amount={sumOf(rows, (r) => r.totalHolidayPay)}
                />
            </td>
            <td className="p-3 text-right">
                {formatIdr(sumOf(rows, (r) => r.totalOvertimeEarnings))}
            </td>
            <td className="p-3 text-right">
                {formatIdr(sumOf(rows, (r) => r.totalPieceEarnings))}
            </td>
            {flags.hasBonus && (
                <td className="p-3 text-right">
                    {formatIdr(sumOf(rows, (r) => r.attendanceBonus))}
                </td>
            )}
            {flags.hasRounding && (
                <td className="p-3 text-right">
                    {formatSignedIdr(sumOf(rows, (r) => r.roundingAdjustment))}
                </td>
            )}
            <td className="p-3 text-right">
                {formatIdr(sumOf(rows, (r) => r.grossPay))}
            </td>
            <td className="p-3 text-right text-red-600">
                {bpjs > 0 ? '-' + formatIdr(bpjs) : '—'}
            </td>
            {flags.hasLoan && (
                <td className="p-3 text-right text-red-600">
                    {loans > 0 ? '-' + formatIdr(loans) : '—'}
                </td>
            )}
            <td className="p-3 text-right">
                {formatIdr(sumOf(rows, (r) => r.netPay))}
            </td>
            <td className="p-3" />
        </tr>
    );
}

/** Penanda periode yang lebih pendek atau panjang karena cut off khusus. */
function PeriodCutoffNotice({ lines }: { lines: readonly string[] }) {
    if (lines.length === 0) return null;
    return (
        <div
            role="note"
            className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200"
        >
            <ul className="space-y-1">
                {lines.map((line) => (
                    <li key={line}>{line}.</li>
                ))}
            </ul>
        </div>
    );
}

function RulesSummary({ policy }: { policy: WeeklyPayrollPolicy }) {
    return (
        <details className="rounded-lg border bg-background/40 px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">
                Aturan hitung yang dipakai
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {describeWeeklyPayrollPolicy(policy).map((line) => (
                    <li key={line}>{line}</li>
                ))}
            </ul>
            <Link
                href={RULES_HREF}
                className="mt-2 inline-block font-medium text-primary hover:underline"
            >
                Ubah aturan gaji mingguan
            </Link>
        </details>
    );
}

export default async function PayrollPage({
    searchParams,
}: {
    searchParams: Promise<{ date?: string }>;
}) {
    const params = await searchParams;
    const date = parseIsoDateParam(params.date);
    const res = await getAllWeeklyPayroll(date);
    const week = res.success && res.data ? res.data : null;
    const rows = week?.rows ?? [];
    const policy = week?.policy ?? null;

    // Minggu yang tampil mengikuti hasil hitung (aturan tenant); bila gagal
    // dimuat, pemilih minggu tetap bisa dipakai dengan minggu Senin–Minggu.
    const today = new Date(`${todayWibDateString()}T00:00:00.000Z`);
    const baseDate = date ? new Date(date) : today;
    const weekStart = week ? new Date(week.weekStart) : startOfWeek(baseDate);
    const weekEnd = week ? new Date(week.weekEnd) : endOfWeek(baseDate);
    const weekDate = weekStart.toISOString().slice(0, 10);

    const loanEntries = toLoanDeductionEntries(rows);
    const loanAccessRes =
        loanEntries.length > 0 ? await getWeeklyLoanDeductionAccess() : null;
    const loanAccess = loanAccessRes?.success ? loanAccessRes.data : null;

    const flags: ColumnFlags = {
        hasBonus: policy?.attendanceBonus.enabled === true,
        hasRounding: policy !== null && policy.rounding.unit !== 0,
        hasLoan: loanEntries.length > 0,
    };
    const columnCount =
        BASE_COLUMN_COUNT +
        (flags.hasBonus ? 1 : 0) +
        (flags.hasRounding ? 1 : 0) +
        (flags.hasLoan ? 1 : 0);
    const bpjsRule = policy ? `${describeBpjsTiming(policy.bpjs.timing)}.` : '';
    const offWeekLabel =
        BPJS_OFF_WEEK_LABELS[policy?.bpjs.timing ?? 'MONTH_END_WEEK'];
    const incompleteEmployeeCount = rows.filter(
        (r) => (r.incompleteDays ?? 0) > 0,
    ).length;

    return (
        <div className="space-y-6">
            <PageHeader
                title="Gaji Mingguan"
                description={`Karyawan harian dan borongan. Harian dari absensi, borongan dari hasil produksi operator. ${bpjsRule ? `${bpjsRule} ` : ''}Periode ${weekLabel(weekStart, weekEnd)}.`}
                actions={
                    <>
                        <UrlWeekPicker
                            currentDate={weekStart}
                            weekStartDay={
                                policy?.weekStartDay ?? DEFAULT_WEEK_START_DAY
                            }
                            cutoffs={policy?.cutoffs}
                            today={today}
                        />
                        {rows.length > 0 && (
                            <>
                                <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="gap-1"
                                >
                                    <a
                                        href={`/api/hrd/payroll/export${date ? `?date=${date}` : ''}`}
                                    >
                                        <Download className="h-4 w-4" /> Unduh
                                        CSV
                                    </a>
                                </Button>
                                <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="gap-1"
                                >
                                    <Link
                                        href={`${SLIPS_HREF}?date=${weekDate}`}
                                    >
                                        <Printer className="h-4 w-4" /> Cetak
                                        slip
                                    </Link>
                                </Button>
                            </>
                        )}
                        <Link
                            href={CUTOFF_HREF}
                            className="text-sm font-medium text-primary hover:underline"
                        >
                            Atur cut off khusus
                        </Link>
                        <Link
                            href="/hrd/payroll-monthly"
                            className="text-sm font-medium text-primary hover:underline"
                        >
                            Karyawan bulanan → Gaji Bulanan
                        </Link>
                    </>
                }
            />

            {!week && (
                <p role="alert" className="text-sm text-destructive">
                    Gagal memuat gaji mingguan. Muat ulang halaman.
                </p>
            )}

            {policy && (
                <PeriodCutoffNotice
                    lines={describePeriodCutoff(policy, weekEnd)}
                />
            )}

            {policy && <RulesSummary policy={policy} />}

            <IncompleteDaysSummaryNotice
                employeeCount={incompleteEmployeeCount}
            />

            {loanEntries.length > 0 && (
                <WeeklyLoanDeductions
                    // Muat ulang isian setelah disimpan atau saat pindah minggu.
                    key={JSON.stringify([
                        weekDate,
                        loanEntries.map(({ line }) => [
                            line.loanId,
                            line.deducted,
                            line.remainingBalance,
                        ]),
                    ])}
                    weekStart={weekDate}
                    entries={loanEntries}
                    canEdit={loanAccess?.canEdit === true && weekStart <= today}
                    inactiveLoanCount={loanAccess?.inactiveLoanCount ?? 0}
                />
            )}

            <Card className="bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0 overflow-hidden">
                <CardHeader>
                    <CardTitle className="text-base">
                        Rekap karyawan aktif
                    </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-muted/40 text-left">
                                <tr>
                                    <th className="p-3">Kode</th>
                                    <th className="p-3">Nama</th>
                                    <th className="p-3">Skema</th>
                                    <th className="p-3 text-right">Hadir</th>
                                    <th className="p-3 text-right">Jam</th>
                                    <th className="p-3 text-right">
                                        Kg dibayar
                                    </th>
                                    <th className="p-3 text-right">
                                        Kg tidak dibayar
                                    </th>
                                    <th className="p-3 text-right">
                                        Upah harian
                                    </th>
                                    <th className="p-3 text-right">Lembur</th>
                                    <th className="p-3 text-right">Borongan</th>
                                    {flags.hasBonus && (
                                        <th className="p-3 text-right">
                                            Premi hadir
                                        </th>
                                    )}
                                    {flags.hasRounding && (
                                        <th className="p-3 text-right">
                                            Pembulatan
                                        </th>
                                    )}
                                    <th className="p-3 text-right">Bruto</th>
                                    <th className="p-3 text-right">BPJS</th>
                                    {flags.hasLoan && (
                                        <th className="p-3 text-right">
                                            Kasbon
                                        </th>
                                    )}
                                    <th className="p-3 text-right">Netto</th>
                                    <th className="p-3 text-right">Slip</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 && (
                                    <tr>
                                        <td
                                            colSpan={columnCount}
                                            className="p-6 text-center text-muted-foreground"
                                        >
                                            Tidak ada data
                                        </td>
                                    </tr>
                                )}
                                {rows.map((row) => (
                                    <PayrollRow
                                        key={row.employeeId}
                                        row={row}
                                        flags={flags}
                                        offWeekLabel={offWeekLabel}
                                        weekDate={weekDate}
                                    />
                                ))}
                            </tbody>
                            {rows.length > 0 && (
                                <tfoot>
                                    <TotalsRow rows={rows} flags={flags} />
                                </tfoot>
                            )}
                        </table>
                    </div>
                    <p className="p-3 text-xs text-muted-foreground border-t">
                        Kg tidak dibayar = hasil produksi tanpa absensi hadir di
                        hari yang sama, atau tarif prosesnya belum diatur.
                        {bpjsRule ? ` ${bpjsRule}` : ''}{' '}
                        <Link href="/hrd/piece-rates" className="underline">
                            Atur tarif borongan
                        </Link>
                    </p>
                </CardContent>
            </Card>
        </div>
    );
}
