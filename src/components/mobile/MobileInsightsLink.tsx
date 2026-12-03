import Link from 'next/link';
import { TrendingUp } from 'lucide-react';

/**
 * Insight portal mobile dipindah dari bottom nav ke halaman "Hari Ini"
 * (jarang dibuka; lihat docs/plan/2026-12-03-konsolidasi-halaman-sepi.md).
 */
export function MobileInsightsLink({ href }: { href: string }) {
    return (
        <Link
            href={href}
            className="flex min-h-11 items-center justify-between rounded-xl border bg-card p-4 text-sm font-semibold"
        >
            <span className="flex items-center gap-2">
                <TrendingUp
                    aria-hidden="true"
                    className="h-4 w-4 text-muted-foreground"
                />
                Lihat insight & tren
            </span>
            <span aria-hidden="true">→</span>
        </Link>
    );
}
