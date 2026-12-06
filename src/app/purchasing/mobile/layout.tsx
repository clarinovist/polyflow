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

const PURCHASING_HEADER_TITLES = [
    { prefix: '/purchasing/mobile', title: 'Hari ini', exact: true },
    { prefix: '/purchasing/mobile/tasks', title: 'Tugas' },
    { prefix: '/purchasing/mobile/insights', title: 'Insight' },
];

export default async function PurchasingMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('purchasing');
    const session = await auth();

    return (
        <MobilePortalShell
            contentId="purchasing-mobile-content"
            telemetryPortalId="purchasing"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMobileHeaderWho('Purchasing', new Date())}
                    titles={PURCHASING_HEADER_TITLES}
                    actions={
                        <MobileAccountMenuServer
                            user={session?.user}
                            accentColor="bg-brand-teal"
                        />
                    }
                />
            }
            bottomNavigation={<MobilePortalBottomNav portal="purchasing" />}
        >
            {children}
        </MobilePortalShell>
    );
}
