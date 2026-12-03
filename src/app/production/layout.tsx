import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { ProductionSidebar } from '@/components/production/production-sidebar';
import { ClockDisplay } from '../kiosk/ClockDisplay';
import {
    canAccessWorkspace,
    getPreferredWorkspaceLanding,
    hasWorkspaceEntitlement,
    hasWorkspaceResourceAccess,
    isPathAllowedByResources,
    isMaterialOrderMobileReviewPath,
} from '@/lib/auth/access-policy';
import { PathBreadCrumb } from '@/components/layout/path-breadcrumb';
import { SidebarSpacer } from '@/components/layout/sidebar-spacer';
import { SkipToMainContent } from '@/components/layout/skip-to-main-content';
import { getMyPermissions } from '@/actions/admin/permissions';
import { PageGroupTabs } from '@/components/navigation/PageGroupTabs';
import { filterPageGroups } from '@/lib/navigation/page-groups';
import { canSeeHppPriceSimulatorShortcut } from '@/lib/auth/hpp-price-simulator-visibility';
import { headers } from 'next/headers';
import { getMainPrisma } from '@/lib/core/prisma';
import { getCentralWorkspaceOptions } from '@/lib/auth/central-workspaces';

export default async function ProductionLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const session = await auth();

    if (!session) {
        redirect('/login');
    }

    // ── Entitlement gate: tenant must own the Production module ──
    if (!hasWorkspaceEntitlement('production')) {
        redirect('/error?error=ModuleNotEntitled');
    }

    const user = {
        name: session.user?.name,
        email: session.user?.email,
        role: (session.user as { role?: string }).role || 'PRODUCTION',
        roles: (session.user as { roles?: string[] }).roles,
        image: session.user?.image,
    };

    const reqHeaders = await headers();
    const pathname = reqHeaders.get('x-pathname') || '/production';

    const permissionsRes = await getMyPermissions();
    const sessionAllowed =
        (session.user as { allowedResources?: string[] })?.allowedResources ||
        [];
    const permissions: string[] | 'ALL' =
        permissionsRes.success && permissionsRes.data
            ? permissionsRes.data
            : sessionAllowed.length > 0
              ? sessionAllowed
              : [];

    const userForPolicy = {
        ...session.user,
        allowedResources:
            permissions === 'ALL' ? sessionAllowed : (permissions as string[]),
    };

    const tenantId = session.user.tenantId;
    const currentTenant = tenantId
        ? await getMainPrisma().tenant.findUnique({
              where: { id: tenantId },
              select: { id: true, name: true },
          })
        : null;
    let workspaces: Awaited<ReturnType<typeof getCentralWorkspaceOptions>> = [];
    try {
        workspaces = await getCentralWorkspaceOptions(
            session.user.globalAccountId,
        );
    } catch {
        // Workspace switching is optional navigation; the current tenant
        // remains usable even if MAIN membership listing is unavailable.
        workspaces = [];
    }

    if (!canAccessWorkspace(userForPolicy, 'production', pathname)) {
        redirect('/dashboard');
    }

    if (!hasWorkspaceResourceAccess(permissions, 'production')) {
        redirect('/dashboard');
    }

    // Nested-only grants: bounce root → preferred page
    if (
        pathname === '/production' &&
        permissions !== 'ALL' &&
        !permissions.includes('/production')
    ) {
        redirect(getPreferredWorkspaceLanding('production', permissions));
    }

    // The mobile material-review surface has a bounded workspace exception for
    // factory managers. Its own layout still enforces the fresh portal policy.
    const materialReview =
        isMaterialOrderMobileReviewPath(pathname) &&
        [userForPolicy.role, ...(userForPolicy.roles ?? [])].includes(
            'FACTORY_MANAGER',
        );
    // Defense in depth: deny deep paths not covered by any granted resource
    if (
        permissions !== 'ALL' &&
        pathname !== '/production' &&
        !materialReview &&
        !isPathAllowedByResources(pathname, permissions)
    ) {
        redirect(getPreferredWorkspaceLanding('production', permissions));
    }

    if (pathname.startsWith('/production/mobile')) {
        return <>{children}</>;
    }

    return (
        <div className="min-h-screen bg-background">
            <SkipToMainContent />
            <ProductionSidebar
                user={user}
                permissions={permissions}
                currentTenantId={currentTenant?.id}
                currentTenantName={currentTenant?.name}
                workspaces={workspaces}
                centralLoginHint={!session.user.globalAccountId}
            />

            <SidebarSpacer className="flex min-h-screen flex-col">
                <header className="sticky top-0 z-30 w-full border-b bg-background/80 backdrop-blur-md px-6 h-16 flex items-center justify-between shadow-sm">
                    <div className="flex items-center gap-3">
                        <div className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                        <div>
                            <p className="text-md font-bold text-foreground">
                                Portal Produksi
                            </p>
                            <p className="text-[10px] text-muted-foreground tracking-widest font-bold">
                                Kendali operasional
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-4">
                        <ClockDisplay />
                        <div
                            id="production-assistant-desktop"
                            className="hidden shrink-0 lg:flex print:hidden"
                        />
                    </div>
                </header>

                <main
                    id="main-content"
                    tabIndex={-1}
                    className="flex-1 bg-muted/20 p-6 min-w-0"
                >
                    <PathBreadCrumb />
                    <PageGroupTabs
                        groups={filterPageGroups('production', permissions, {
                            // Same rule as the sidebar shortcut: no price access → no tab.
                            exclude: canSeeHppPriceSimulatorShortcut(
                                permissions,
                                user.roles ?? (user.role ? [user.role] : []),
                            )
                                ? []
                                : ['/production/costing/simulator'],
                        })}
                    />
                    {children}
                </main>
            </SidebarSpacer>
        </div>
    );
}
