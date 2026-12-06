'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    Activity,
    Grid2X2,
    Home,
    ListChecks,
    MessageCircle,
} from 'lucide-react';
import { getMobilePortalById } from '@/lib/mobile/mobile-portal-registry';
import { cn } from '@/lib/utils/utils';
import { MobileNavActiveMarker } from '@/components/mobile/MobileNavActiveMarker';
import {
    NAV_CONTAINER_CLASS,
    STACKED_NAV_CLASS,
    STACKED_NAV_ITEM_CLASS,
    mobileNavLinkClass,
} from '@/components/mobile/mobile-nav-styles';

const ICONS = {
    home: Home,
    attention: ListChecks,
    insights: Activity,
    ask: MessageCircle,
} as const;
const items = getMobilePortalById('admin')?.navigation ?? [];

export function AdminMobileBottomNav() {
    const pathname = usePathname();
    return (
        <nav
            aria-label="Navigasi Admin Mobile"
            className={cn(NAV_CONTAINER_CLASS.decision, STACKED_NAV_CLASS)}
        >
            {items.map((item) => {
                const Icon = ICONS[item.id as keyof typeof ICONS] ?? Grid2X2;
                const itemPathname = item.path.split('?')[0];
                const active =
                    pathname === itemPathname ||
                    (itemPathname !== '/mobile/admin' &&
                        itemPathname !== '/mobile' &&
                        pathname.startsWith(itemPathname + '/'));
                return (
                    <Link
                        key={item.path}
                        href={item.path}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                            mobileNavLinkClass('decision', active),
                            STACKED_NAV_ITEM_CLASS,
                        )}
                    >
                        <MobileNavActiveMarker tone="decision" active={active}>
                            <Icon
                                aria-hidden="true"
                                className="h-5 w-5 transition-transform duration-150 ease-out group-active:scale-90"
                            />
                        </MobileNavActiveMarker>
                        <span className="max-w-full truncate">
                            {item.label}
                        </span>
                    </Link>
                );
            })}
        </nav>
    );
}
