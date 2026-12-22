'use client';

import {
    LayoutDashboard,
    Clock,
    Wallet,
    Scale,
    CalendarRange,
    HandCoins,
    CalendarDays,
    Gavel,
    AlertTriangle,
    Users,
    Shield,
    Timer,
    CalendarClock,
    CalendarOff,
} from 'lucide-react';
import { PortalSidebarBase } from '@/components/layout/portal-sidebar-base';
import { PortalNavGroup } from '@/components/layout/portal-nav-item';
import { AdminBackButton } from '@/components/layout/admin-back-button';
import { hrdSidebarLabels } from '@/lib/labels';
import { filterNavGroups } from '@/lib/auth/permission-match';
import { collapsePageGroups } from '@/lib/navigation/page-groups';
import { TenantSwitcher } from '@/components/layout/tenant-switcher';
import type { CentralWorkspaceOption } from '@/lib/auth/central-workspaces';

interface HrdSidebarProps {
    user: {
        name?: string | null;
        email?: string | null;
        role?: string | null;
        image?: string | null;
    };
    permissions?: string[] | 'ALL';
    currentTenantId?: string;
    currentTenantName?: string;
    workspaces?: CentralWorkspaceOption[];
    centralLoginHint?: boolean;
}

/**
 * Satu daftar tanpa judul kelompok: Ringkasan, Karyawan, Kehadiran, Penggajian.
 * Halaman turunan tampil sebagai tab lewat page groups (page-groups.ts), jadi
 * urutan di sini menentukan posisi entri grup di sidebar.
 */
const hrdLinks = [
    {
        heading: '',
        items: [
            {
                href: '/hrd',
                icon: LayoutDashboard,
                label: hrdSidebarLabels.homeBoard,
                exact: true,
            },
            {
                href: '/hrd/employees',
                icon: Users,
                label: hrdSidebarLabels.employees,
            },
            {
                href: '/hrd/disciplinary',
                icon: Gavel,
                label: hrdSidebarLabels.disciplinary,
            },
            {
                href: '/hrd/alerts',
                icon: AlertTriangle,
                label: hrdSidebarLabels.alerts,
            },
            {
                href: '/hrd/attendance',
                icon: Clock,
                label: hrdSidebarLabels.attendance,
            },
            {
                href: '/hrd/leave',
                icon: CalendarDays,
                label: hrdSidebarLabels.leave,
            },
            {
                href: '/hrd/overtime',
                icon: Timer,
                label: hrdSidebarLabels.overtime,
            },
            {
                href: '/hrd/shifts',
                icon: CalendarClock,
                label: hrdSidebarLabels.shifts,
            },
            {
                href: '/hrd/holidays',
                icon: CalendarOff,
                label: hrdSidebarLabels.holidays,
            },
            {
                href: '/hrd/payroll',
                icon: Wallet,
                label: hrdSidebarLabels.payrollWeekly,
            },
            {
                href: '/hrd/payroll-monthly',
                icon: CalendarRange,
                label: hrdSidebarLabels.payrollMonthly,
            },
            { href: '/hrd/bpjs', icon: Shield, label: hrdSidebarLabels.bpjs },
            {
                href: '/hrd/piece-rates',
                icon: Scale,
                label: hrdSidebarLabels.pieceRates,
            },
            {
                href: '/hrd/loans',
                icon: HandCoins,
                label: hrdSidebarLabels.loans,
            },
        ],
    },
];

/** Sidebar entries visible for the given permissions, page groups collapsed. */
export function getHrdNavGroups(permissions: string[] | 'ALL' | undefined) {
    return collapsePageGroups(filterNavGroups(hrdLinks, permissions));
}

export function HrdSidebar({
    user,
    permissions,
    currentTenantId,
    currentTenantName,
    workspaces = [],
    centralLoginHint = false,
}: HrdSidebarProps) {
    const filteredGroups = getHrdNavGroups(permissions);
    return (
        <PortalSidebarBase
            user={user}
            portalName="Portal HRD"
            accentColor="rose"
        >
            {currentTenantName && (
                <div className="px-3 pt-3">
                    <TenantSwitcher
                        currentTenantId={currentTenantId}
                        currentTenantName={currentTenantName}
                        workspaces={workspaces}
                        centralLoginHint={centralLoginHint}
                    />
                </div>
            )}
            <div className="px-3 mb-2 mt-2">
                <AdminBackButton />
            </div>
            {filteredGroups.map((group) => (
                <PortalNavGroup
                    key={group.heading}
                    heading={group.heading}
                    items={group.items}
                    accentColor="rose"
                />
            ))}
        </PortalSidebarBase>
    );
}
