import React from 'react';
import { auth } from '@/auth';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { MobileAccountMenuServer } from '@/components/layout/mobile-account-menu-server';
import { isMobileSupervisorOperator } from '@/lib/mobile/mobile-access-policy';
import {
    MobilePortalBottomNav,
    MobilePortalShell,
    MobileWorkHeader,
} from '@/components/mobile';
import { buildMobileHeaderWho } from '@/components/mobile/mobile-header-date';
import { requireMobilePortalPageAccess } from '@/lib/mobile/mobile-portal-page-access';

const PRODUCTION_HEADER_TITLES = [
    { prefix: '/production/mobile', title: 'Hari ini', exact: true },
    { prefix: '/production/mobile/tasks/new', title: 'Buat SPK' },
    { prefix: '/production/mobile/tasks', title: 'SPK' },
    { prefix: '/production/mobile/attendance', title: 'Absensi' },
    { prefix: '/production/mobile/maintenance', title: 'Maintenance' },
    { prefix: '/production/mobile/material-orders', title: 'Permintaan bahan' },
    { prefix: '/production/mobile/insights', title: 'Insight' },
];

export default async function ProductionMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('production-supervisor');
    const session = await auth();
    const user = session?.user as
        | { role?: string; roles?: string[]; isSuperAdmin?: boolean }
        | undefined;
    const canOperate = isMobileSupervisorOperator(user);
    const roleLabel = canOperate ? 'Supervisor produksi' : 'Kepala pabrik';

    return (
        <MobilePortalShell
            contentId="production-mobile-content"
            telemetryPortalId="production-supervisor"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMobileHeaderWho(roleLabel, new Date())}
                    titles={PRODUCTION_HEADER_TITLES}
                    actions={
                        <>
                            {canOperate && (
                                <Link
                                    href="/production/mobile/tasks/new"
                                    className="inline-flex min-h-11 items-center gap-1 rounded-full bg-brand-teal px-3 py-1 text-xs font-semibold text-white hover:bg-brand-teal/90"
                                >
                                    <Plus
                                        aria-hidden="true"
                                        className="h-3.5 w-3.5"
                                    />
                                    <span className="hidden min-[360px]:inline">
                                        Buat{' '}
                                    </span>
                                    SPK
                                </Link>
                            )}
                            <MobileAccountMenuServer
                                user={session?.user}
                                accentColor="bg-brand-teal"
                            />
                        </>
                    }
                />
            }
            bottomNavigation={
                <MobilePortalBottomNav
                    portal="production"
                    readOnly={!canOperate}
                />
            }
        >
            {children}
        </MobilePortalShell>
    );
}
