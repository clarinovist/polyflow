import type { ReactNode } from 'react';
import { formatRupiah } from '@/lib/utils/utils';

type CustomerReceivableGroupProps = {
    customerName: string;
    invoiceCount: number;
    totalRemaining: number;
    defaultOpen: boolean;
    children: ReactNode;
};

export function CustomerReceivableGroup({
    customerName,
    invoiceCount,
    totalRemaining,
    defaultOpen,
    children,
}: CustomerReceivableGroupProps) {
    return (
        <details
            open={defaultOpen}
            className="rounded-xl border bg-card shadow-sm"
        >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
                <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                        {customerName}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                        {invoiceCount} nota terbuka
                    </span>
                </span>
                <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">
                    {formatRupiah(totalRemaining)}
                </span>
            </summary>
            <div className="space-y-3 border-t p-3">{children}</div>
        </details>
    );
}
