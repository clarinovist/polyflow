import { LeaveRequestsManager } from '@/components/hrd/LeaveRequestsManager';
import { PageHeader } from '@/components/ui/page-header';

const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
type LeaveStatus = (typeof LEAVE_STATUSES)[number];

function isLeaveStatus(value: string | undefined): value is LeaveStatus {
    return LEAVE_STATUSES.some((status) => status === value);
}

export default async function LeavePage({
    searchParams,
}: {
    searchParams: Promise<{ status?: string; requestId?: string }>;
}) {
    const params = await searchParams;
    const initialStatus = isLeaveStatus(params.status)
        ? params.status
        : undefined;
    const initialRequestId = params.requestId?.trim() || undefined;
    return (
        <div className="space-y-6">
            <PageHeader
                title="Cuti & Izin"
                description="Pengajuan dan persetujuan cuti karyawan"
            />
            <LeaveRequestsManager
                initialStatus={initialStatus}
                initialRequestId={initialRequestId}
            />
        </div>
    );
}
