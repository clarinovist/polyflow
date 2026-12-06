import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { MarketingBottomNav } from '@/components/field/MarketingBottomNav';
import { FieldMobileFrame } from '@/components/field/FieldMobileFrame';
import { MobileAccountMenuServer } from '@/components/layout/mobile-account-menu-server';
import { MobilePortalShell, MobileWorkHeader } from '@/components/mobile';
import { isMobileUserAgent } from '@/lib/mobile/mobile-access-policy';
import { requireMobilePortalPageAccess } from '@/lib/mobile/mobile-portal-page-access';

const MARKETING_HEADER_TITLES = [
    {
        prefix: '/field/marketing',
        title: 'Prioritas tim hari ini',
        exact: true,
    },
    { prefix: '/field/marketing/team', title: 'Tim' },
    { prefix: '/field/marketing/reviews', title: 'Antrean review' },
    { prefix: '/field/marketing/insights', title: 'Insight' },
];

const marketingDateFormatter = new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Jakarta',
});

function buildMarketingWho(now: Date): string {
    return `Marketing · ${marketingDateFormatter.format(now)}`;
}

export default async function MarketingMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('marketing-supervisor');
    const session = await auth();
    if (!session) redirect('/login');

    const content = (
        <MobilePortalShell
            contentId="field-marketing-content"
            telemetryPortalId="marketing-supervisor"
            className="bg-background dark:bg-background"
            header={
                <MobileWorkHeader
                    tone="decision"
                    who={buildMarketingWho(new Date())}
                    titles={MARKETING_HEADER_TITLES}
                    actions={
                        <MobileAccountMenuServer
                            user={session.user}
                            accentColor="bg-brand-teal"
                        />
                    }
                />
            }
            bottomNavigation={<MarketingBottomNav />}
        >
            {children}
        </MobilePortalShell>
    );

    const userAgent = (await headers()).get('user-agent') ?? '';
    return isMobileUserAgent(userAgent) ? (
        content
    ) : (
        <FieldMobileFrame>{content}</FieldMobileFrame>
    );
}
