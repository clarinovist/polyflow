'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import { ClipboardList, HandCoins, Home, Package } from 'lucide-react';
import { cn } from '@/lib/utils/utils';
import { canSeeNavHref } from '@/lib/auth/permission-match';

const TOUCH_TARGET_CLASS = 'min-h-[60px]';

type BadgeKey = 'home' | 'orders' | 'collection' | 'stock';

interface FieldNavTab {
    href: string;
    label: string;
    icon: LucideIcon;
    badgeKey: BadgeKey;
    resource?: string;
    /** Rute yang hanya cocok persis, tanpa ikut sub-rute. */
    exactPaths?: readonly string[];
    /** Prefix rute yang membuat tab aktif, termasuk sub-rute. */
    activePrefixes: readonly string[];
}

const tabs: FieldNavTab[] = [
    {
        href: '/field/sales',
        label: 'Kunjungan',
        icon: Home,
        badgeKey: 'home',
        exactPaths: ['/field/sales'],
        activePrefixes: [
            '/field/sales/customers',
            '/field/sales/visits',
            '/field/sales/claims',
        ],
    },
    {
        href: '/field/sales/orders',
        label: 'Order',
        icon: ClipboardList,
        badgeKey: 'orders',
        activePrefixes: ['/field/sales/orders'],
    },
    {
        href: '/field/sales/collection',
        label: 'Tagih',
        icon: HandCoins,
        badgeKey: 'collection',
        activePrefixes: ['/field/sales/collection', '/field/sales/receivables'],
    },
    {
        href: '/field/sales/stock',
        label: 'Stok',
        icon: Package,
        resource: '/warehouse/inventory',
        badgeKey: 'stock',
        activePrefixes: ['/field/sales/stock'],
    },
];

interface FieldBottomNavProps {
    permissions?: string[] | 'ALL';
    badges?: Partial<Record<BadgeKey, number>>;
}

function isTabActive(tab: FieldNavTab, pathname: string): boolean {
    if (tab.exactPaths?.includes(pathname)) return true;
    return tab.activePrefixes.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
}

function FieldNavLink({
    tab,
    isActive,
    badgeCount,
}: {
    tab: FieldNavTab;
    isActive: boolean;
    badgeCount?: number;
}) {
    const Icon = tab.icon;
    return (
        <Link
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
                'group flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-xs font-medium transition-colors',
                TOUCH_TARGET_CLASS,
                isActive
                    ? 'font-semibold text-brand-teal dark:text-brand-teal-light'
                    : 'text-muted-foreground active:text-brand-teal',
            )}
        >
            <span
                className={cn(
                    'rounded-full px-4 py-1 transition-colors',
                    isActive && 'bg-brand-teal/10',
                )}
            >
                <span className="relative flex">
                    <Icon
                        aria-hidden="true"
                        className="h-5 w-5 transition-transform duration-150 ease-out group-active:scale-90"
                    />
                    {!!badgeCount && badgeCount > 0 && (
                        <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-kiosk-stop px-1 text-[9px] leading-none font-bold text-white">
                            {badgeCount > 99 ? '99+' : badgeCount}
                        </span>
                    )}
                </span>
            </span>
            <span className="max-w-full truncate">{tab.label}</span>
        </Link>
    );
}

export function FieldBottomNav({ permissions, badges }: FieldBottomNavProps) {
    const pathname = usePathname();

    const visibleTabs = tabs.filter((tab) =>
        canSeeNavHref(
            tab.resource ?? tab.href,
            permissions,
            tab.resource ? '/warehouse' : '/sales',
        ),
    );

    return (
        <nav
            aria-label="Navigasi sales lapangan"
            className="fixed right-0 bottom-0 left-0 z-50 border-t bg-background pb-[env(safe-area-inset-bottom)]"
        >
            <div
                className="grid h-16"
                style={{
                    gridTemplateColumns: `repeat(${visibleTabs.length}, minmax(0, 1fr))`,
                }}
            >
                {visibleTabs.map((tab) => (
                    <FieldNavLink
                        key={tab.href}
                        tab={tab}
                        isActive={isTabActive(tab, pathname)}
                        badgeCount={badges?.[tab.badgeKey]}
                    />
                ))}
            </div>
        </nav>
    );
}
