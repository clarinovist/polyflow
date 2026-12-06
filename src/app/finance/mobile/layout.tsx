import React from 'react';
import { auth } from '@/auth';
import { MobileAccountMenuServer } from '@/components/layout/mobile-account-menu-server';
import {
    MobilePortalBottomNav,
    MobilePortalShell,
    MobileWorkHeader,
} from '@/components/mobile';
import { buildMobileHeaderWho } from '@/components/mobile/mobile-header-date';
import { requireMobilePortalPageAccess } from '@/lib/mobile/mobile-portal-page-access';

const FINANCE_HEADER_TITLES = [
    { prefix: '/finance/mobile', title: 'Hari ini', exact: true },
    { prefix: '/finance/mobile/tasks', title: 'Faktur/Jurnal' },
    { prefix: '/finance/mobile/insights', title: 'Insight' },
];

export default async function FinanceMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('finance');
    const session = await auth();

    return (
        <MobilePortalShell
            contentId="finance-mobile-content"
            telemetryPortalId="finance"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMobileHeaderWho('Finance', new Date())}
                    titles={FINANCE_HEADER_TITLES}
                    actions={
                        <MobileAccountMenuServer
                            user={session?.user}
                            accentColor="bg-brand-teal"
                        />
                    }
                />
            }
            bottomNavigation={<MobilePortalBottomNav portal="finance" />}
        >
            {children}
        </MobilePortalShell>
    );
}
