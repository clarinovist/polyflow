import { getHrdMobileOverview } from '@/actions/hrd/mobile-dashboard';
import { DashboardSectionState } from '@/components/dashboard/DashboardMetricPrimitives';
import { MobileDataFreshness, MobileSectionHeader } from '@/components/mobile';
import { MobileQueueRow } from '@/components/mobile/MobileQueueRow';
import { MobileReadError } from '@/components/mobile/MobileReadError';
import {
    ROUTE_HEADING_CLASS,
    buildDecisionHeadline,
} from '@/components/mobile/mobile-heading-styles';

const HRD_TASKS_FALLBACK = 'Pengajuan Cuti & Izin Menunggu';

export default async function HrdTasksPage() {
    const response = await getHrdMobileOverview();
    if (!response.success)
        return <MobileReadError title="Daftar cuti belum tersedia" />;

    const { generatedAt, attention } = response.data;
    const pendingLeave = attention.pendingLeave;
    const pendingCount =
        pendingLeave.status === 'AVAILABLE' ? pendingLeave.data.count : null;
    const headline = buildDecisionHeadline([pendingCount], HRD_TASKS_FALLBACK);
    return (
        <div className="space-y-4">
            <div className="space-y-1">
                <MobileSectionHeader
                    level={1}
                    title={headline}
                    className={ROUTE_HEADING_CLASS}
                />
                <MobileDataFreshness generatedAt={generatedAt} />
            </div>
            {pendingCount !== null ? (
                <section className="space-y-3">
                    <MobileSectionHeader
                        title="Perlu keputusan"
                        className="px-0 py-0"
                    />
                    <MobileQueueRow
                        label="Pengajuan cuti & izin"
                        value={pendingCount}
                        unit="pengajuan"
                    />
                    <div className="space-y-3 rounded-2xl border bg-card p-4">
                        <p className="text-sm text-muted-foreground">
                            {pendingCount} pengajuan menunggu persetujuan.
                            Ringkasan mobile tidak memuat baris atau identitas
                            karyawan.
                        </p>
                        <p className="text-sm text-muted-foreground">
                            Persetujuan tetap dilakukan melalui workbench
                            desktop HRD oleh pengguna yang memiliki akses ke
                            modul Cuti.
                        </p>
                    </div>
                </section>
            ) : (
                <DashboardSectionState
                    state="UNAVAILABLE"
                    title="Hitungan pengajuan cuti tidak tersedia"
                    description="Kegagalan baca tidak dianggap sebagai antrean kosong."
                />
            )}
        </div>
    );
}
