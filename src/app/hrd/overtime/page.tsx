import { getOvertimeOverview } from '@/actions/hrd/overtime';
import {
    OvertimeRequestsManager,
    type OvertimeRow,
} from '@/components/hrd/overtime/OvertimeRequestsManager';
import { PageHeader } from '@/components/ui/page-header';

const TITLE = 'Lembur';
const DESCRIPTION =
    'Pengajuan lembur dari kiosk dan HP karyawan, serta lembur yang dicatat HRD.';
export default async function OvertimePage({
    searchParams,
}: {
    searchParams: Promise<{ status?: string }>;
}) {
    const params = await searchParams;
    const res = await getOvertimeOverview(params.status);

    if (!res.success) {
        return (
            <div className="space-y-6">
                <PageHeader title={TITLE} />
                <p role="alert" className="text-sm text-destructive">
                    Gagal memuat data lembur. Muat ulang halaman.
                </p>
            </div>
        );
    }
    const {
        requests,
        employees,
        today,
        overtimeSource,
        manualOvertimeBasis,
        canEdit,
        counts,
        activeFilter,
    } = res.data;

    return (
        <div className="space-y-6">
            <PageHeader title={TITLE} description={DESCRIPTION} />
            <OvertimeRequestsManager
                requests={requests satisfies OvertimeRow[]}
                employees={employees}
                today={today}
                overtimeSource={overtimeSource}
                manualOvertimeBasis={manualOvertimeBasis}
                canEdit={canEdit}
                counts={counts}
                activeFilter={activeFilter}
            />
        </div>
    );
}
