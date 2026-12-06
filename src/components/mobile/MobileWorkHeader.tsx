'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils/utils';

export interface MobileWorkHeaderTitle {
    prefix: string;
    title: string;
    exact?: boolean;
}

interface MobileWorkHeaderProps {
    who: string;
    titles: MobileWorkHeaderTitle[];
    fallbackTitle?: string;
    tone?: 'work' | 'decision';
    subtitle?: string;
    actions?: ReactNode;
}

const CLOCK_TIME_ZONE = 'Asia/Jakarta';
const CLOCK_REFRESH_MS = 30_000;

const TITLE_CLASS_BY_TONE = {
    work: 'pb-3 text-xl font-bold',
    decision: 'text-2xl font-bold leading-tight',
} as const;

const clockFormatter = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: CLOCK_TIME_ZONE,
});

function formatClockHHmm(date: Date): string {
    const parts = clockFormatter.formatToParts(date);
    const hour = parts.find((part) => part.type === 'hour')?.value ?? '';
    const minute = parts.find((part) => part.type === 'minute')?.value ?? '';
    return `${hour}.${minute}`;
}

function isRouteMatch(
    { prefix, exact }: MobileWorkHeaderTitle,
    pathname: string,
) {
    if (exact) return pathname === prefix;
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function resolveTitle(
    titles: MobileWorkHeaderTitle[],
    pathname: string,
): string | undefined {
    return titles.find((entry) => isRouteMatch(entry, pathname))?.title;
}

/** Null on the server and first client render, so the clock never causes a hydration mismatch. */
function useClock(): Date | null {
    const [now, setNow] = useState<Date | null>(null);

    useEffect(() => {
        const tick = () => setNow(new Date());
        tick();
        const timerId = setInterval(tick, CLOCK_REFRESH_MS);
        return () => clearInterval(timerId);
    }, []);

    return now;
}

function HeaderClock() {
    const now = useClock();
    if (!now) return null;
    return (
        <time
            dateTime={now.toISOString()}
            className="font-mono text-xs text-white/70 tabular-nums"
        >
            {formatClockHHmm(now)}
        </time>
    );
}

/**
 * Navy header for mobile work portals. Row 1 identifies the user and shows the
 * clock plus actions; row 2 shows the route title as a paragraph so the page
 * keeps ownership of the single H1.
 */
export function MobileWorkHeader({
    who,
    titles,
    fallbackTitle,
    tone = 'work',
    subtitle,
    actions,
}: MobileWorkHeaderProps) {
    const pathname = usePathname();
    const title = resolveTitle(titles, pathname) ?? fallbackTitle;

    return (
        <header className="sticky top-0 z-40 bg-brand-navy-deep px-4 pt-[env(safe-area-inset-top)] text-white">
            <div className="flex min-h-11 items-center justify-between gap-3">
                <span className="min-w-0 truncate text-xs text-white/70">
                    {who}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                    <HeaderClock />
                    {actions}
                </div>
            </div>
            <div className={cn(tone === 'decision' && 'pb-4')}>
                {title && <p className={TITLE_CLASS_BY_TONE[tone]}>{title}</p>}
                {subtitle && (
                    <p className="mt-1 text-sm text-white/70">{subtitle}</p>
                )}
            </div>
        </header>
    );
}
