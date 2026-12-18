import { getOvertimeOverview } from '@/actions/hrd/overtime';
import {
    OvertimeRequestsManager,
    type OvertimeRow,
} from '@/components/hrd/overtime/OvertimeRequestsManager';
import type { OvertimeStatus } from '@/components/hrd/overtime/overtime-labels';
import { PageHeader } from '@/components/ui/page-header';

const TITLE = 'Lembur';
const DESCRIPTION =
    'Pengajuan lembur dari kiosk dan HP karyawan, serta lembur yang dicatat HRD.';
const STATUSES: readonly OvertimeStatus[] = [
    'PENDING',
    'APPROVED',
    'REJECTED',
    'CANCELLED',
];

function parseStatus(value: string | undefined): OvertimeStatus | undefined {
    return STATUSES.find((status) => status === value);
}

export default async function OvertimePage({
    searchParams,
}: {
    searchParams: Promise<{ status?: string }>;
}) {
    const params = await searchParams;
    const status = parseStatus(params.status);
    const res = await getOvertimeOverview(status);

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
                activeFilter={status ?? 'ALL'}
            />
        </div>
    );
}
