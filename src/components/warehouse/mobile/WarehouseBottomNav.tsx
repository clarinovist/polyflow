'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Truck, Package, ClipboardList } from 'lucide-react';
import { cn } from '@/lib/utils/utils';
import { MobileNavActiveMarker } from '@/components/mobile/MobileNavActiveMarker';
import {
    NAV_CONTAINER_CLASS,
    mobileNavLinkClass,
} from '@/components/mobile/mobile-nav-styles';

const TOUCH_TARGET_CLASS = 'min-h-[60px]';

const tabs = [
    { href: '/warehouse/mobile', label: 'Beranda', icon: Home },
    { href: '/warehouse/mobile/outgoing', label: 'Muat', icon: Truck },
    { href: '/warehouse/mobile/incoming', label: 'Terima', icon: Package },
    { href: '/warehouse/mobile/opname', label: 'Opname', icon: ClipboardList },
];

export function WarehouseBottomNav() {
    const pathname = usePathname();

    return (
        <nav
            aria-label="Navigasi gudang mobile"
            className={cn(
                NAV_CONTAINER_CLASS.work,
                'pb-[env(safe-area-inset-bottom)]',
            )}
        >
            <div
                className="grid h-16"
                style={{
                    gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
                }}
            >
                {tabs.map((tab) => {
                    const isActive =
                        tab.href === '/warehouse/mobile'
                            ? pathname === tab.href
                            : pathname.startsWith(tab.href);
                    return (
                        <Link
                            key={tab.href}
                            href={tab.href}
                            aria-current={isActive ? 'page' : undefined}
                            className={cn(
                                mobileNavLinkClass('work', isActive),
                                TOUCH_TARGET_CLASS,
                            )}
                        >
                            <MobileNavActiveMarker
                                tone="work"
                                active={isActive}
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
