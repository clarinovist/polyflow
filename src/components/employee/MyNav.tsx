'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import { Home, Wallet, Factory, Calendar, LogOut } from 'lucide-react';
import { logoutEmployee } from '@/actions/employee/auth';
import { toast } from 'sonner';
import { cn } from '@/lib/utils/utils';
import { MobileNavActiveMarker } from '@/components/mobile/MobileNavActiveMarker';
import {
    NAV_CONTAINER_CLASS,
    mobileNavLinkClass,
} from '@/components/mobile/mobile-nav-styles';

interface MyNavItem {
    href: string;
    label: string;
    icon: LucideIcon;
    exact?: boolean;
}

/** Sidebar lg ke atas: urutan dan label seperti sebelumnya. */
const SIDEBAR_ITEMS: MyNavItem[] = [
    { href: '/my', label: 'Beranda', icon: Home, exact: true },
    { href: '/my/gaji', label: 'Gaji Saya', icon: Wallet },
    { href: '/my/produksi', label: 'Hasil Produksi', icon: Factory },
    { href: '/my/absensi', label: 'Absensi & Izin', icon: Calendar },
];

/** Menu bawah HP: empat tab, label pendek agar muat di layar 360px. */
const BOTTOM_BAR_ITEMS: MyNavItem[] = [
    { href: '/my', label: 'Beranda', icon: Home, exact: true },
    { href: '/my/absensi', label: 'Absen', icon: Calendar },
    { href: '/my/produksi', label: 'Hasil', icon: Factory },
    { href: '/my/gaji', label: 'Gaji', icon: Wallet },
];

const BOTTOM_TOUCH_TARGET_CLASS = 'min-h-[60px]';

function isItemActive(item: MyNavItem, pathname: string): boolean {
    if (item.exact) return pathname === item.href;
    return pathname.startsWith(item.href);
}

export function MyLogoutButton({ className }: { className?: string }) {
    const router = useRouter();

    const onLogout = async () => {
        await logoutEmployee();
        toast.success('Keluar');
        router.push('/my/login');
        router.refresh();
    };

    return (
        <button
            type="button"
            onClick={onLogout}
            className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-muted-foreground hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/20 whitespace-nowrap shrink-0',
                className,
            )}
        >
            <LogOut className="h-4 w-4" /> Keluar
        </button>
    );
}

function SidebarLink({ item, active }: { item: MyNavItem; active: boolean }) {
    const Icon = item.icon;
    return (
        <Link
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors',
                active
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-muted text-muted-foreground hover:text-foreground',
            )}
        >
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
        </Link>
    );
}

function BottomBarLink({ item, active }: { item: MyNavItem; active: boolean }) {
    const Icon = item.icon;
    return (
        <Link
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
                mobileNavLinkClass('work', active),
                BOTTOM_TOUCH_TARGET_CLASS,
            )}
        >
            <MobileNavActiveMarker tone="work" active={active}>
                <Icon
                    aria-hidden="true"
                    className="h-5 w-5 transition-transform duration-150 ease-out group-active:scale-90"
                />
            </MobileNavActiveMarker>
            <span className="max-w-full truncate">{item.label}</span>
        </Link>
    );
}

/** Sidebar di lg ke atas; menu bawah tetap di HP. Keluar di HP ada di Beranda. */
export function MyNav() {
    const pathname = usePathname();

    return (
        <>
            <nav className="hidden flex-col gap-1 p-2 lg:flex lg:p-3">
                <div className="flex flex-1 flex-col gap-1">
                    {SIDEBAR_ITEMS.map((item) => (
                        <SidebarLink
                            key={item.href}
                            item={item}
                            active={isItemActive(item, pathname)}
                        />
                    ))}
                </div>
                <div className="flex-1" />
                <MyLogoutButton />
            </nav>
            <nav
                aria-label="Navigasi karyawan"
                className={cn(
                    NAV_CONTAINER_CLASS.work,
                    'pb-[env(safe-area-inset-bottom)] lg:hidden',
                )}
            >
                <div
                    className="grid h-16"
                    style={{
                        gridTemplateColumns: `repeat(${BOTTOM_BAR_ITEMS.length}, minmax(0, 1fr))`,
                    }}
                >
                    {BOTTOM_BAR_ITEMS.map((item) => (
                        <BottomBarLink
                            key={item.href}
                            item={item}
                            active={isItemActive(item, pathname)}
                        />
                    ))}
                </div>
            </nav>
        </>
    );
}
