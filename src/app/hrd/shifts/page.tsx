import { MobileReadError } from '@/components/mobile/MobileReadError';
import { PageHeader } from '@/components/ui/page-header';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { getWorkShifts } from '@/actions/admin/work-shifts';
import { getShiftRoster } from '@/actions/hrd/shift-roster';
import { ShiftRosterPlanner } from '@/components/hrd/shifts/ShiftRosterPlanner';
import { ShiftList } from '@/components/production/ShiftList';
import { ShiftPageHeader } from '@/components/production/ShiftPageHeader';
import { parseRosterDate } from '@/services/hrd/attendance-roster-service';
import { todayWibDateString } from '@/services/hrd/shift-window';

const CARD_CLASS =
    'bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0';
/** Periode awal jadwal: hari ini sampai enam hari berikutnya (satu minggu). */
const DEFAULT_PERIOD_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function defaultRosterPeriod(): { from: string; to: string } {
    const from = todayWibDateString();
    const start = parseRosterDate(from) ?? new Date();
    const to = new Date(
        start.getTime() + (DEFAULT_PERIOD_DAYS - 1) * MS_PER_DAY,
    );
    return { from, to: to.toISOString().slice(0, 10) };
}

async function renderRosterSection() {
    const period = defaultRosterPeriod();
    const result = await getShiftRoster(period.from, period.to);

    return (
        <Card className={CARD_CLASS}>
            <CardHeader>
                <CardTitle className="text-base">
                    Jadwal shift per periode
                </CardTitle>
                <CardDescription>
                    Pilih rentang tanggal, lalu pindahkan karyawan ke shift
                    pagi, sore, atau malam. Tidak perlu mengatur satu per satu
                    di profil karyawan.
                </CardDescription>
            </CardHeader>
            <CardContent>
                {result.success && result.data ? (
                    <ShiftRosterPlanner
                        initialFrom={period.from}
                        initialTo={period.to}
                        initialRoster={{
                            shifts: result.data.shifts,
                            employees: result.data.employees,
                        }}
                        canEdit={result.data.canEdit}
                    />
                ) : (
                    <p role="alert" className="text-sm text-destructive">
                        Jadwal shift per periode gagal dimuat. Muat ulang
                        halaman.
                    </p>
                )}
            </CardContent>
        </Card>
    );
}

/**
 * Jam shift kerja untuk HRD. Data sama dengan Produksi → Pengaturan Shift;
 * jadwal shift per periode diatur di kartu bawah, shift tetap tiap karyawan
 * dipilih di profil karyawan (tab Shift).
 */
export default async function HrdShiftsPage() {
    const result = await getWorkShifts();
    if (!result.success || !result.data) {
        return <MobileReadError title="Jam shift gagal dimuat" />;
    }

    return (
        <div className="min-w-0 space-y-6">
            <PageHeader
                title="Jam Shift"
                description="Atur jam masuk dan pulang tiap shift, misalnya Kantor 08:00–16:00 dan Produksi 07:00–15:00. Jadwal shift per periode (daftar karyawan per shift) diatur di kartu bawah; shift tetap tiap karyawan dipilih di profil karyawan, tab Shift. Karyawan tanpa shift memakai shift aktif yang paling pagi."
                actions={<ShiftPageHeader />}
            />
            <ShiftList shifts={result.data} />
            {await renderRosterSection()}
        </div>
    );
}
