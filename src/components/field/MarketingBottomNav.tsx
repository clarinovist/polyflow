'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChartNoAxesCombined, ClipboardCheck, Home, Users } from 'lucide-react';
import { cn } from '@/lib/utils/utils';

const tabs = [
    { href: '/field/marketing', label: 'Hari Ini', icon: Home },
    { href: '/field/marketing/team', label: 'Tim', icon: Users },
    {
        href: '/field/marketing/reviews',
        label: 'Review',
        icon: ClipboardCheck,
    },
    {
        href: '/field/marketing/insights',
        label: 'Insight',
        icon: ChartNoAxesCombined,
    },
] as const;

export function MarketingBottomNav() {
    const pathname = usePathname();

    return (
        <nav
            aria-label="Navigasi marketing supervisor"
            className="fixed right-0 bottom-0 left-0 z-50 border-t-0 bg-brand-navy-deep pb-[env(safe-area-inset-bottom)]"
        >
            <div className="grid h-16 grid-cols-4">
                {tabs.map((tab) => {
                    const active =
                        tab.href === '/field/marketing'
                            ? pathname === tab.href
                            : pathname === tab.href ||
                              pathname.startsWith(`${tab.href}/`);
                    return (
                        <Link
                            key={tab.href}
                            href={tab.href}
                            aria-current={active ? 'page' : undefined}
                            className={cn(
                                'group relative flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium transition-colors',
                                active
                                    ? 'font-semibold text-white'
                                    : 'text-white/60 active:text-white',
                            )}
                        >
                            {active && (
                                <span
                                    aria-hidden="true"
                                    className="absolute top-0 right-[30%] left-[30%] h-[3px] rounded-b bg-brand-gold-light"
                                />
                            )}
                            <tab.icon
                                aria-hidden="true"
                                className="h-5 w-5 transition-transform duration-150 ease-out group-active:scale-90"
                            />
                            <span className="max-w-full truncate">
                                {tab.label}
                            </span>
                        </Link>
                    );
                })}
            </div>
        </nav>
    );
}
