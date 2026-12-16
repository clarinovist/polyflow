import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatOvertimeHours } from '@/lib/hrd/overtime-presets';

export interface MyOvertimeRequestRow {
    id: string;
    /** 'YYYY-MM-DD' */
    workDate: string;
    hours: number;
    reason: string | null;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    reviewNotes: string | null;
}

const STATUS_LABEL: Record<MyOvertimeRequestRow['status'], string> = {
    PENDING: 'Menunggu',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
    CANCELLED: 'Dibatalkan',
};

const STATUS_CLASS: Record<MyOvertimeRequestRow['status'], string> = {
    PENDING: 'bg-amber-100 text-amber-700',
    APPROVED: 'bg-emerald-100 text-emerald-700',
    REJECTED: 'bg-rose-100 text-rose-700',
    CANCELLED: 'bg-muted text-muted-foreground',
};

function formatShort(isoDate: string): string {
    return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('id-ID', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
    });
}

function describeNote(row: MyOvertimeRequestRow): string {
    const reason = row.reason ?? '-';
    const isClosed = row.status === 'REJECTED' || row.status === 'CANCELLED';
    return isClosed && row.reviewNotes
        ? `${reason} · "${row.reviewNotes}"`
        : reason;
}

export function MyOvertimeRequestsCard({
    requests,
}: {
    requests: ReadonlyArray<MyOvertimeRequestRow>;
}) {
    if (requests.length === 0) return null;

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-xs">Pengajuan Lembur Saya</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
                <div className="divide-y">
                    {requests.map((r) => (
                        <div key={r.id} className="p-3 flex justify-between">
                            <div>
                                <div className="text-xs font-medium">
                                    {formatShort(r.workDate)} ·{' '}
                                    {formatOvertimeHours(r.hours)}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                    {describeNote(r)}
                                </div>
                            </div>
                            <div
                                className={`text-xs px-2 py-0.5 rounded-full inline-block self-start ${STATUS_CLASS[r.status]}`}
                            >
                                {STATUS_LABEL[r.status]}
                            </div>
                        </div>
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}
