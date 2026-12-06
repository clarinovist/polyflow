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

const HRD_HEADER_TITLES = [
    { prefix: '/hrd/mobile', title: 'Hari ini', exact: true },
    { prefix: '/hrd/mobile/attendance', title: 'Absensi' },
    { prefix: '/hrd/mobile/tasks', title: 'Cuti & Izin' },
    { prefix: '/hrd/mobile/insights', title: 'Insight' },
];

export default async function HrdMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('hrd-supervisor');
    const session = await auth();

    return (
        <MobilePortalShell
            contentId="hrd-mobile-content"
            telemetryPortalId="hrd-supervisor"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMobileHeaderWho('HRD', new Date())}
                    titles={HRD_HEADER_TITLES}
                    actions={
                        <MobileAccountMenuServer
                            user={session?.user}
                            accentColor="bg-brand-teal"
                        />
                    }
                />
            }
            bottomNavigation={<MobilePortalBottomNav portal="hrd" />}
        >
            {children}
        </MobilePortalShell>
    );
}
