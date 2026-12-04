import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { InventoryAdjustmentReportEvent } from '@/services/accounting/inventory-adjustment-report-service';
import { sourceHref } from './inventory-adjustment-format';

/** Source link kept to one line: long free-text adjustment notes are cut with "…" and shown in full on hover. */
export function InventoryAdjustmentSourceLink({
    event,
    className = 'max-w-56',
}: {
    event: Pick<
        InventoryAdjustmentReportEvent,
        'sourceType' | 'sourceId' | 'sourceLabel'
    >;
    className?: string;
}) {
    return (
        <Link
            href={sourceHref(event.sourceType, event.sourceId)}
            title={event.sourceLabel}
            aria-label={`Lihat sumber ${event.sourceLabel}`}
            className={`inline-flex items-center gap-1 text-primary hover:underline ${className}`}
        >
            <span className="truncate">{event.sourceLabel}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        </Link>
    );
}
