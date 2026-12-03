'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils/utils';
import {
    findActivePageGroup,
    type PageGroup,
} from '@/lib/navigation/page-groups';

interface PageGroupTabsProps {
    /** Grup yang sudah disaring izin di server (`filterPageGroups`). */
    groups: PageGroup[];
}

/**
 * Tab antar-halaman dalam satu page group. Tidak merender apa pun di luar
 * halaman anggota atau bila hanya satu tab yang terlihat.
 */
export function PageGroupTabs({ groups }: PageGroupTabsProps) {
    const pathname = usePathname();
    const active = findActivePageGroup(groups, pathname);
    if (!active) return null;

    return (
        <nav
            aria-label={active.group.label}
            className="mb-4 -mx-1 overflow-x-auto border-b print:hidden"
        >
            <ul className="flex min-w-max gap-1 px-1">
                {active.group.items.map((item) => {
                    const isActive = item.href === active.activeHref;
                    return (
                        <li key={item.href}>
                            <Link
                                href={item.href}
                                aria-current={isActive ? 'page' : undefined}
                                className={cn(
                                    'inline-flex min-h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors',
                                    isActive
                                        ? 'border-primary text-foreground'
                                        : 'border-transparent text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {item.label}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
