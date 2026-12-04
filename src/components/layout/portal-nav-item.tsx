'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils/utils';
import { LucideIcon, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useSidebarCollapse } from '@/components/layout/sidebar-collapse-context';

interface NavItemProps {
    href: string;
    icon: LucideIcon;
    label: string;
    accentColor?: 'primary' | 'emerald' | 'blue' | 'purple' | 'amber' | 'rose';
    exact?: boolean;
    children?: NavItemProps[];
    /** Page group entry: also active on these hrefs (see page-groups.ts). */
    matchHrefs?: string[];
}

interface NavGroupProps {
    /** Empty heading renders the items as a plain list (no collapsible header). */
    heading: string;
    items: NavItemProps[];
    accentColor?: 'primary' | 'emerald' | 'blue' | 'purple' | 'amber' | 'rose';
    defaultOpen?: boolean;
}

function isNavItemActive(
    href: string,
    pathname: string,
    searchParams: URLSearchParams,
    exact?: boolean,
) {
    const [targetPath, targetQueryString] = href.split('?');
    const pathMatches = exact
        ? pathname === targetPath
        : pathname === targetPath ||
          (targetPath !== '/' && pathname.startsWith(targetPath));

    if (!pathMatches) {
        return false;
    }

    if (!targetQueryString) {
        return true;
    }

    const targetQuery = new URLSearchParams(targetQueryString);
    return Array.from(targetQuery.entries()).every(
        ([key, value]) => searchParams.get(key) === value,
    );
}

function isItemActive(
    item: Pick<NavItemProps, 'href' | 'exact' | 'matchHrefs'>,
    pathname: string,
    searchParams: URLSearchParams,
) {
    if (isNavItemActive(item.href, pathname, searchParams, item.exact)) {
        return true;
    }
    return (item.matchHrefs ?? []).some((matchHref) =>
        isNavItemActive(matchHref, pathname, searchParams),
    );
}

function isSubtreeActive(
    items: NavItemProps[],
    pathname: string,
    searchParams: URLSearchParams,
): boolean {
    return items.some((item) => {
        if (isItemActive(item, pathname, searchParams)) return true;
        if (item.children)
            return isSubtreeActive(item.children, pathname, searchParams);
        return false;
    });
}

/**
 * Gaya menu aktif seragam untuk semua portal (sidebar navy, garis emas).
 * `accentColor` per portal dipertahankan di props demi kompatibilitas, tetapi
 * tidak lagi mewarnai menu aktif: pastel per portal tidak terbaca di latar navy.
 */
const ACTIVE_ACCENT = {
    bg: 'nav-active-marker bg-sidebar-accent text-sidebar-accent-foreground',
    icon: 'text-sidebar-accent-foreground',
} as const;

function PortalNavItem({
    href,
    icon: Icon,
    label,
    accentColor = 'primary',
    exact,
    children,
    matchHrefs,
}: NavItemProps) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const isActive = isItemActive(
        { href, exact, matchHrefs },
        pathname,
        searchParams,
    );
    const hasChildren = children && children.length > 0;
    const childIsActive =
        hasChildren && isSubtreeActive(children!, pathname, searchParams);
    const [isOpen, setIsOpen] = useState(childIsActive ?? false);
    const { isCollapsed } = useSidebarCollapse();

    const activeClasses = ACTIVE_ACCENT.bg;
    const iconActiveClasses = ACTIVE_ACCENT.icon;

    // Collapsed mode: icon-only with tooltip
    if (isCollapsed) {
        const parentActive = isActive || childIsActive;
        return (
            <Link
                href={hasChildren ? href : href}
                title={label}
                className={cn(
                    'flex items-center justify-center rounded-lg py-2 transition-colors mx-1',
                    parentActive
                        ? activeClasses
                        : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground',
                )}
            >
                <Icon
                    className={cn(
                        'h-4 w-4',
                        parentActive
                            ? iconActiveClasses
                            : 'text-muted-foreground',
                    )}
                />
            </Link>
        );
    }

    // Parent with children: clickable header that toggles + renders children
    if (hasChildren) {
        const parentActive = isActive || childIsActive;
        return (
            <div className="space-y-0.5">
                <button
                    onClick={() => setIsOpen(!isOpen)}
                    className={cn(
                        'flex w-full items-center gap-3 rounded-lg px-3 py-2 transition-colors font-medium text-sm',
                        parentActive
                            ? activeClasses
                            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground',
                    )}
                >
                    <Icon
                        className={cn(
                            'h-4 w-4',
                            parentActive
                                ? iconActiveClasses
                                : 'text-muted-foreground',
                        )}
                    />
                    <span className="flex-1 text-left">{label}</span>
                    {isOpen ? (
                        <ChevronDown className="h-3 w-3 opacity-60" />
                    ) : (
                        <ChevronRight className="h-3 w-3 opacity-60" />
                    )}
                </button>
                {isOpen && (
                    <div className="ml-4 pl-3 border-l border-border/60 space-y-0.5">
                        {children!.map((child) => (
                            <PortalNavItem
                                key={child.href}
                                {...child}
                                accentColor={accentColor}
                            />
                        ))}
                    </div>
                )}
            </div>
        );
    }

    // Leaf item: regular link
    return (
        <Link
            href={href}
            className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 transition-colors font-medium text-sm',
                isActive
                    ? activeClasses
                    : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground',
            )}
        >
            <Icon
                className={cn(
                    'h-4 w-4',
                    isActive ? iconActiveClasses : 'text-muted-foreground',
                )}
            />
            <span>{label}</span>
        </Link>
    );
}

export function PortalNavGroup({
    heading,
    items,
    accentColor = 'primary',
    defaultOpen = true,
}: NavGroupProps) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const isChildActive = isSubtreeActive(items, pathname, searchParams);
    const [isOpen, setIsOpen] = useState(defaultOpen || isChildActive);
    const { isCollapsed } = useSidebarCollapse();

    if (items.length === 0) return null;

    // Collapsed mode or no heading: just the items
    if (isCollapsed || !heading) {
        return (
            <div className="space-y-0.5">
                {items.map((item) => (
                    <PortalNavItem
                        key={item.href}
                        {...item}
                        accentColor={accentColor}
                    />
                ))}
            </div>
        );
    }

    return (
        <div className="space-y-1">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
            >
                {heading}
                {isOpen ? (
                    <ChevronDown className="h-3 w-3" />
                ) : (
                    <ChevronRight className="h-3 w-3" />
                )}
            </button>
            <div
                className={cn(
                    'space-y-1 overflow-hidden transition-all ml-2',
                    isOpen ? 'block' : 'hidden',
                )}
            >
                {items.map((item) => (
                    <PortalNavItem
                        key={item.href}
                        {...item}
                        accentColor={accentColor}
                    />
                ))}
            </div>
        </div>
    );
}
