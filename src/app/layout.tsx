import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { extractSubdomain } from '@/lib/core/subdomain';
import { getCompanyConfigWithOverridesAsync } from '@/lib/config/company-settings';
import { Toaster } from 'sonner';
import { ThemeProvider } from '@/components/layout/theme-provider';
import { SidebarCollapseProvider } from '@/components/layout/sidebar-collapse-context';
import './globals.css';

const geistSans = { variable: 'font-sans' };
const geistMono = { variable: 'font-mono' };

export async function generateMetadata(): Promise<Metadata> {
    let tenantTitle = 'PolyFlow ERP';
    let tenantName = '';

    try {
        const h = await headers();
        const host = h.get('host') || '';
        const forwarded = h.get('x-forwarded-host') || '';
        const subdomain = extractSubdomain(forwarded || host);

        if (subdomain) {
            const company = await getCompanyConfigWithOverridesAsync().catch(
                () => null,
            );
            tenantName =
                company?.name ||
                subdomain.charAt(0).toUpperCase() + subdomain.slice(1);
            tenantTitle = `${tenantName} — PolyFlow ERP`;
        } else {
            const rawHost = (forwarded || host).split(':')[0].toLowerCase();
            if (rawHost.startsWith('admin.')) {
                tenantTitle = 'SuperAdmin — PolyFlow ERP';
            }
        }
    } catch {
        // Fallback to default static title
    }

    return {
        title: {
            default: tenantTitle,
            template: `%s | ${tenantName || 'PolyFlow'}`,
        },
        description:
            'ERP produksi untuk pabrik plastik berbasis ekstrusi yang menghubungkan bahan, produksi, stok, dan pengiriman.',
        manifest: '/manifest.json',
        icons: {
            icon: [{ url: '/polyflow-icon.svg', type: 'image/svg+xml' }],
            apple: [
                { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
            ],
        },
    };
}

export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: [
        { media: '(prefers-color-scheme: light)', color: '#ffffff' },
        { media: '(prefers-color-scheme: dark)', color: '#09090b' },
    ],
};

import { SessionProvider } from '@/components/auth/SessionProvider';
import SessionTimeoutHandler from '@/components/auth/SessionTimeoutHandler';
import { PwaRegister } from '@/components/layout/pwa-register';
import { DesktopViewBanner } from '@/components/layout/desktop-view-banner';
import { AutoChangelogBanner } from '@/components/layout/auto-changelog-banner';
import { DeploymentUpdateBanner } from '@/components/layout/deployment-update-banner';
import { PolyflowChatWidget } from '@/components/support/polyflow-chat-widget';
import { FeatureUsageTracker } from '@/components/analytics/feature-usage-tracker';
import { OwnerLearningNotice } from '@/components/analytics/owner-learning-notice';

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="id" suppressHydrationWarning>
            <body
                className={`${geistSans.variable} ${geistMono.variable} antialiased`}
                suppressHydrationWarning
            >
                <SessionProvider>
                    <ThemeProvider>
                        <SidebarCollapseProvider>
                            <PwaRegister />
                            <FeatureUsageTracker />
                            <OwnerLearningNotice />
                            {children}
                            <AutoChangelogBanner />
                            <DesktopViewBanner />
                            <DeploymentUpdateBanner />
                            <PolyflowChatWidget
                                contextualProfilesEnabled={
                                    process.env
                                        .ASSISTANT_CONTEXTUAL_PROFILES ===
                                    'true'
                                }
                            />
                            <Toaster position="bottom-right" richColors />
                            <SessionTimeoutHandler />
                        </SidebarCollapseProvider>
                    </ThemeProvider>
                </SessionProvider>
            </body>
        </html>
    );
}
