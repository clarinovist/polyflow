import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { FactoryManagerExecutiveOverview } from '@/actions/production/mobile-supervisor';
import { MaterialDaysOfCoverCard } from '@/components/inventory/MaterialDaysOfCoverCard';
import { cn } from '@/lib/utils/utils';

export { ROUTE_HEADING_CLASS } from '@/components/mobile/mobile-heading-styles';

const CHIP_TONE = {
    go: 'bg-kiosk-go-soft text-kiosk-go-ink',
    warn: 'bg-kiosk-warn-soft text-kiosk-warn-ink',
    stop: 'bg-kiosk-stop-soft text-kiosk-stop-ink',
} as const;

const QUEUE_BORDER_TONE = {
    warn: 'border-l-kiosk-warn',
    stop: 'border-l-kiosk-stop',
} as const;

export function ProductionSectionHeading({
    id,
    children,
}: {
    id?: string;
    children: React.ReactNode;
}) {
    return (
        <h2
            id={id}
            className="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
        >
            {children}
        </h2>
    );
}

export function ProductionStatTile({
    label,
    value,
    unit,
}: {
    label: string;
    value: number;
    unit?: string;
}) {
    return (
        <div className="min-w-0 rounded-2xl border bg-card p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono text-lg font-bold tabular-nums text-foreground">
                    {value}
                </span>
                {unit && (
                    <span className="text-xs text-muted-foreground">
                        {unit}
                    </span>
                )}
            </p>
        </div>
    );
}

export function ProductionSectionUnavailable({ label }: { label: string }) {
    return (
        <div
            role="status"
            className="rounded-xl border border-dashed border-kiosk-warn bg-kiosk-warn-soft px-3 py-3 text-sm text-kiosk-warn-ink"
        >
            {label} tidak tersedia. Nilai tidak diganti dengan nol.
        </div>
    );
}

export function ProductionNotConfigured({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <p className="rounded-xl bg-muted px-3 py-3 text-sm text-muted-foreground">
            {children}
        </p>
    );
}

export function ProductionStatusChip({
    tone,
    children,
}: {
    tone: keyof typeof CHIP_TONE;
    children: React.ReactNode;
}) {
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold',
                CHIP_TONE[tone],
            )}
        >
            {children}
        </span>
    );
}

export function ProductionQueueRow({
    label,
    value,
    unit,
    href,
    tone = 'warn',
}: {
    label: string;
    value: number;
    unit?: string;
    href?: string | null;
    tone?: keyof typeof QUEUE_BORDER_TONE;
}) {
    const className = cn(
        'block min-h-14 rounded-2xl border border-l-4 bg-card p-4',
        QUEUE_BORDER_TONE[tone],
    );
    const body = (
        <span className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-sm font-semibold">{label}</span>
            <span className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-lg font-bold tabular-nums text-foreground">
                    {value}
                </span>
                {unit && (
                    <span className="text-xs text-muted-foreground">
                        {unit}
                    </span>
                )}
                {href && (
                    <ChevronRight
                        aria-hidden="true"
                        className="h-4 w-4 text-muted-foreground"
                    />
                )}
            </span>
        </span>
    );
    return href ? (
        <Link href={href} className={className}>
            {body}
        </Link>
    ) : (
        <div className={className}>{body}</div>
    );
}

export function ProductionMaterialCoverSection({
    cover,
}: {
    cover: FactoryManagerExecutiveOverview['materialCover'];
}) {
    if (cover.status === 'UNAVAILABLE') {
        return <ProductionSectionUnavailable label="Bahan hampir habis" />;
    }
    return <MaterialDaysOfCoverCard items={cover.data.items} />;
}
