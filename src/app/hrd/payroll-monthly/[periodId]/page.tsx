import { PayslipsPeriodView } from '@/components/hrd/PayslipsPeriodView';
import { EntityStatusTimeline } from '@/components/shared/EntityStatusTimeline';

export default async function PayrollPeriodDetailPage({
    params,
}: {
    params: Promise<{ periodId: string }>;
}) {
    const { periodId } = await params;
    return (
        <div className="space-y-6">
            <PayslipsPeriodView periodId={periodId} />
            <EntityStatusTimeline
                entityType="PayrollPeriod"
                entityId={periodId}
            />
        </div>
    );
}
