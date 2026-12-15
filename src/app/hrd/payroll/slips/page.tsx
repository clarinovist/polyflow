import {
    getAllWeeklyPayroll,
    getEmployeeWeeklyPayrollWeek,
} from '@/actions/hrd/payroll';
import { WeeklyPayslipPrintView } from '@/components/hrd/weekly-payslip/WeeklyPayslipPrintView';
import { PageHeader } from '@/components/ui/page-header';
import { parseIsoDateParam } from '@/services/hrd/week-range';
import {
    buildWeeklyPayslips,
    type WeeklyPayslipView,
} from '@/services/hrd/weekly-payslip-view';

const TITLE = 'Slip Gaji Mingguan';
const DESCRIPTION =
    'Karyawan harian dan borongan yang punya catatan di minggu ini. Hitungan mengikuti aturan gaji mingguan.';
const PAYROLL_HREF = '/hrd/payroll';
const MAX_EMPLOYEE_ID_LENGTH = 100;

/**
 * `?employeeId=`: undefined = semua karyawan; null = parameter ada tetapi tidak
 * bisa dipakai (kosong, ganda, terlalu panjang), sehingga tidak ada slip yang dicetak.
 */
function parseEmployeeParam(value: unknown): string | null | undefined {
    if (value === undefined) return undefined;
    const isUsable =
        typeof value === 'string' &&
        value !== '' &&
        value.length <= MAX_EMPLOYEE_ID_LENGTH;
    return isUsable ? value : null;
}

/** Slip gaji mingguan siap cetak: semua karyawan minggu itu, atau satu karyawan (?employeeId=). */
export default async function WeeklyPayslipsPage({
    searchParams,
}: {
    searchParams: Promise<{
        date?: string | string[];
        employeeId?: string | string[];
    }>;
}) {
    const params = await searchParams;
    const date = parseIsoDateParam(params.date);
    const employeeId = parseEmployeeParam(params.employeeId);
    const backHref = date ? `${PAYROLL_HREF}?date=${date}` : PAYROLL_HREF;
    const slipsView = (slips: WeeklyPayslipView[], isRoundingOn: boolean) => (
        <div className="space-y-4">
            <PageHeader title={TITLE} description={DESCRIPTION} />
            <WeeklyPayslipPrintView
                slips={slips}
                isRoundingOn={isRoundingOn}
                backHref={backHref}
            />
        </div>
    );
    if (employeeId === null) return slipsView([], false);

    // Slip satu karyawan dihitung sendiri, tanpa menghitung seluruh karyawan minggu itu.
    const res = employeeId
        ? await getEmployeeWeeklyPayrollWeek(employeeId, date)
        : await getAllWeeklyPayroll(date);
    if (!res.success || !res.data) {
        return (
            <div className="space-y-6">
                <PageHeader title={TITLE} />
                <p role="alert" className="text-sm text-destructive">
                    Gagal memuat slip gaji mingguan. Muat ulang halaman.
                </p>
            </div>
        );
    }
    const { rows, policy } = res.data;

    return slipsView(buildWeeklyPayslips(rows), policy.rounding.unit !== 0);
}
