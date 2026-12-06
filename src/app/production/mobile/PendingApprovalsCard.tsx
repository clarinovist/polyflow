import type {
    ProductionMobilePendingApprovals,
    ProductionMobileSection,
} from '@/services/production/production-mobile-dashboard-service';
import {
    ProductionQueueRow,
    ProductionSectionUnavailable,
} from './production-home-parts';

function ApprovalRow({
    label,
    section,
    href,
}: {
    label: string;
    section: ProductionMobileSection<{ count: number }>;
    href: string | null;
}) {
    if (section.status !== 'AVAILABLE') {
        return <ProductionSectionUnavailable label={label} />;
    }
    return (
        <ProductionQueueRow
            label={label}
            value={section.data.count}
            href={href}
        />
    );
}

export function PendingApprovalsCard({
    approvals,
}: {
    approvals: ProductionMobilePendingApprovals;
}) {
    return (
        <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
                Menunggu persetujuan Anda
            </p>
            <ApprovalRow
                label="Perawatan mesin"
                section={approvals.maintenance}
                href={approvals.links.maintenance}
            />
            <ApprovalRow
                label="Permintaan bahan"
                section={approvals.materialOrders}
                href={approvals.links.materialOrders}
            />
        </div>
    );
}
