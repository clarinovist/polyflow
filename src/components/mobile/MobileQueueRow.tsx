import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils/utils';

const ROW_CLASS = 'block min-h-14 rounded-2xl border border-l-4 bg-card p-4';

const TONE_CLASS = {
    warn: 'border-l-kiosk-warn',
    stop: 'border-l-kiosk-stop',
} as const;

interface MobileQueueRowProps {
    label: string;
    value: number | string;
    unit?: string;
    href?: string | null;
    tone?: keyof typeof TONE_CLASS;
}

/**
 * Baris antrean "Perlu keputusan" pada beranda portal HP mode keputusan.
 * Pemanggil mengirim '—' untuk angka yang tidak tersedia; nol tidak pernah dipakai sebagai pengganti.
 */
export function MobileQueueRow({
    label,
    value,
    unit,
    href,
    tone = 'warn',
}: MobileQueueRowProps) {
    const className = cn(ROW_CLASS, TONE_CLASS[tone]);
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
