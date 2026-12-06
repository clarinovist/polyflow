import type { ReactNode } from 'react';
import { auth } from '@/auth';
import { MobileAccountMenuServer } from '@/components/layout/mobile-account-menu-server';
import { MobilePortalShell, MobileWorkHeader } from '@/components/mobile';
import { buildMobileHeaderWho } from '@/components/mobile/mobile-header-date';
import { requireMobilePortalPageAccess } from '@/lib/mobile/mobile-portal-page-access';
import { AdminMobileBottomNav } from './admin-mobile-bottom-nav';

const ADMIN_HEADER_TITLES = [
    { prefix: '/mobile/admin', title: 'Hari ini', exact: true },
    { prefix: '/mobile/admin/attention', title: 'Perhatian' },
    { prefix: '/mobile/admin/insights', title: 'Insight' },
    { prefix: '/mobile/admin/ask', title: 'Tanya' },
];

export default async function AdminMobileLayout({
    children,
}: {
    children: ReactNode;
}) {
    await requireMobilePortalPageAccess('admin');
    const session = await auth();

    return (
        <MobilePortalShell
            contentId="admin-mobile-content"
            telemetryPortalId="admin"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMobileHeaderWho('Admin', new Date())}
                    titles={ADMIN_HEADER_TITLES}
                    fallbackTitle="Admin"
                    actions={<MobileAccountMenuServer user={session?.user} />}
                />
            }
            bottomNavigation={<AdminMobileBottomNav />}
        >
            {children}
        </MobilePortalShell>
    );
}
