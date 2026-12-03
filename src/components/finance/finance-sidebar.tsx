'use client';

import {
    LayoutDashboard,
    Receipt,
    CreditCard,
    FileText,
    BookOpen,
    Settings2,
    Calendar,
    Building2,
    History as HistoryIcon,
    Zap,
    Calculator,
    TrendingUp,
    Wallet,
    Landmark,
    ReceiptText,
} from 'lucide-react';
import { PortalSidebarBase } from '@/components/layout/portal-sidebar-base';
import { PortalNavGroup } from '@/components/layout/portal-nav-item';
import { AdminBackButton } from '@/components/layout/admin-back-button';
import { financeSidebarLabels } from '@/lib/labels';
import { filterNavGroups } from '@/lib/auth/permission-match';
import { collapsePageGroups } from '@/lib/navigation/page-groups';
import { TenantSwitcher } from '@/components/layout/tenant-switcher';
import type { CentralWorkspaceOption } from '@/lib/auth/central-workspaces';

interface FinanceSidebarProps {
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

export const financeLinks = [
    {
        heading: 'Hari Ini',
        items: [
            {
                href: '/finance',
                icon: LayoutDashboard,
                label: financeSidebarLabels.dashboard,
                exact: true,
            },
        ],
    },
    {
        heading: 'Operasi Kas',
        items: [
            {
                href: '/finance/petty-cash',
                icon: Wallet,
                label: financeSidebarLabels.pettyCash,
                children: [
                    {
                        href: '/finance/petty-cash/reports/daily',
                        icon: FileText,
                        label: financeSidebarLabels.pettyCashDailyReport,
                    },
                    {
                        href: '/finance/petty-cash/reports/cash-opname',
                        icon: FileText,
                        label: financeSidebarLabels.pettyCashCashOpname,
                    },
                    {
                        href: '/finance/petty-cash/reports/rekap',
                        icon: FileText,
                        label: financeSidebarLabels.pettyCashRekap,
                    },
                ],
            },
            {
                href: '/finance/reimbursements',
                icon: ReceiptText,
                label: financeSidebarLabels.salesReimbursements,
            },
            {
                href: '/finance/bank-reconciliation',
                icon: Landmark,
                label: financeSidebarLabels.bankReconciliation,
            },
            {
                href: '/finance/aging',
                icon: HistoryIcon,
                label: financeSidebarLabels.aging,
            },
        ],
    },
    {
        heading: 'Piutang & Hutang',
        items: [
            {
                href: '/finance/quick-entry',
                icon: Zap,
                label: financeSidebarLabels.quickEntry,
            },
            {
                href: '/finance/invoices/sales',
                icon: Receipt,
                label: financeSidebarLabels.receivables,
            },
            {
                href: '/finance/returns',
                icon: HistoryIcon,
                label: financeSidebarLabels.salesReturns,
            },
            {
                href: '/finance/payments/received',
                icon: CreditCard,
                label: financeSidebarLabels.customerPayments,
            },
            {
                href: '/finance/invoices/purchase',
                icon: FileText,
                label: financeSidebarLabels.payables,
            },
            {
                href: '/finance/payments/sent',
                icon: CreditCard,
                label: financeSidebarLabels.supplierPayments,
            },
            {
                href: '/finance/rekap-hutang',
                icon: FileText,
                label: financeSidebarLabels.rekapHutang,
            },
            {
                href: '/finance/rekap-piutang',
                icon: FileText,
                label: financeSidebarLabels.rekapPiutang,
            },
            {
                href: '/finance/rekap-piutang-karyawan',
                icon: FileText,
                label: financeSidebarLabels.rekapPiutangKaryawan,
            },
        ],
    },
    {
        heading: 'Akuntansi',
        items: [
            {
                href: '/finance/inventory-reconciliation',
                icon: FileText,
                label: 'Rekonsiliasi nilai ATK',
            },
            {
                href: '/finance/journals',
                icon: BookOpen,
                label: financeSidebarLabels.journalEntries,
            },
            {
                href: '/finance/assets',
                icon: Building2,
                label: financeSidebarLabels.fixedAssets,
            },
            {
                href: '/finance/foh-allocation',
                icon: Calculator,
                label: financeSidebarLabels.fohAllocation,
            },
        ],
    },
    {
        heading: financeSidebarLabels.budgetPlanning,
        items: [
            {
                href: '/finance/budgeting',
                icon: TrendingUp,
                label: financeSidebarLabels.budgeting,
                children: [
                    {
                        href: '/finance/budgeting/input',
                        icon: Wallet,
                        label: financeSidebarLabels.budgetInput,
                    },
                    {
                        href: '/finance/budgeting/variance',
                        icon: FileText,
                        label: financeSidebarLabels.budgetVariance,
                    },
                ],
            },
        ],
    },
    {
        heading: 'Laporan',
        items: [
            {
                href: '/finance/production-cost-recovery',
                icon: FileText,
                label: 'Pemulihan biaya SPK',
            },
            {
                href: '/finance/reports',
                icon: FileText,
                label: financeSidebarLabels.reportsHub,
                exact: true,
            },
        ],
    },
    {
        heading: 'Pengaturan',
        items: [
            {
                href: '/finance/coa',
                icon: Settings2,
                label: financeSidebarLabels.chartOfAccounts,
                children: [
                    {
                        href: '/finance/coa/roles',
                        icon: Settings2,
                        label: 'Role Mapping',
                    },
                    {
                        href: '/finance/coa/revenue-rules',
                        icon: Settings2,
                        label: financeSidebarLabels.revenueRules,
                    },
                ],
            },
            {
                href: '/finance/periods',
                icon: Calendar,
                label: financeSidebarLabels.fiscalPeriods,
            },
            {
                href: '/finance/opening-balance',
                icon: HistoryIcon,
                label: financeSidebarLabels.openingBalance,
            },
            {
                href: '/finance/payment-banks',
                icon: Landmark,
                label: financeSidebarLabels.paymentBanks,
            },
        ],
    },
];

export function FinanceSidebar({
    user,
    permissions,
    currentTenantId,
    currentTenantName,
    workspaces = [],
    centralLoginHint = false,
}: FinanceSidebarProps) {
    const filteredGroups = collapsePageGroups(
        filterNavGroups(financeLinks, permissions),
    );
    return (
        <PortalSidebarBase
            user={user}
            portalName="Portal Keuangan"
            accentColor="purple"
            assistantSlots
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
                    accentColor="purple"
                />
            ))}
        </PortalSidebarBase>
    );
}
