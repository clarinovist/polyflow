'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChartNoAxesCombined, ClipboardCheck, Home, Users } from 'lucide-react';
import { cn } from '@/lib/utils/utils';
import { MobileNavActiveMarker } from '@/components/mobile/MobileNavActiveMarker';
import {
    NAV_CONTAINER_CLASS,
    mobileNavLinkClass,
} from '@/components/mobile/mobile-nav-styles';

const TOUCH_TARGET_CLASS = 'min-h-[60px]';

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
            className={cn(
                NAV_CONTAINER_CLASS.decision,
                'pb-[env(safe-area-inset-bottom)]',
            )}
        >
            <div className="grid h-16 grid-cols-4">
                {tabs.map((tab) => {
                    const active =
                        tab.href === '/field/marketing'
                            ? pathname === tab.href
                            : pathname === tab.href ||
                              pathname.startsWith(tab.href + '/');
                    return (
                        <Link
                            key={tab.href}
                            href={tab.href}
                            aria-current={active ? 'page' : undefined}
                            className={cn(
                                mobileNavLinkClass('decision', active),
                                TOUCH_TARGET_CLASS,
                            )}
                        >
                            <MobileNavActiveMarker
                                tone="decision"
                                active={active}
                            >
                                <tab.icon
                                    aria-hidden="true"
                                    className="h-5 w-5 transition-transform duration-150 ease-out group-active:scale-90"
                                />
                            </MobileNavActiveMarker>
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
