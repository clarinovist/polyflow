import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { HrdSidebar } from '@/components/hrd/hrd-sidebar';
import {
    canAccessWorkspace,
    getPreferredWorkspaceLanding,
    hasWorkspaceEntitlement,
    hasWorkspaceResourceAccess,
    isPathAllowedByResources,
} from '@/lib/auth/access-policy';
import { PathBreadCrumb } from '@/components/layout/path-breadcrumb';
import { SidebarSpacer } from '@/components/layout/sidebar-spacer';
import { SkipToMainContent } from '@/components/layout/skip-to-main-content';
import { getMyPermissions } from '@/actions/admin/permissions';
import { PageGroupTabs } from '@/components/navigation/PageGroupTabs';
import { filterPageGroups } from '@/lib/navigation/page-groups';
import { headers } from 'next/headers';
import { getMainPrisma } from '@/lib/core/prisma';
import { getCentralWorkspaceOptions } from '@/lib/auth/central-workspaces';

export default async function HrdLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const session = await auth();

    if (!session?.user) {
        redirect('/login');
    }

    // ── Entitlement gate: tenant must own the HRD module ──
    if (!hasWorkspaceEntitlement('hrd')) {
        redirect('/error?error=ModuleNotEntitled');
    }

    const reqHeaders = await headers();
    const pathname = reqHeaders.get('x-pathname') || '/hrd';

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

    if (!canAccessWorkspace(userForPolicy, 'hrd', pathname)) {
        redirect('/dashboard?error=Unauthorized');
    }

    if (!hasWorkspaceResourceAccess(permissions, 'hrd')) {
        redirect('/dashboard?error=Unauthorized');
    }

    if (
        pathname === '/hrd' &&
        permissions !== 'ALL' &&
        !permissions.includes('/hrd')
    ) {
        redirect(getPreferredWorkspaceLanding('hrd', permissions));
    }

    // Defense in depth: deny deep paths not covered by any granted resource
    if (
        permissions !== 'ALL' &&
        pathname !== '/hrd' &&
        !isPathAllowedByResources(pathname, permissions)
    ) {
        redirect(getPreferredWorkspaceLanding('hrd', permissions));
    }

    if (pathname.startsWith('/hrd/mobile')) {
        return <>{children}</>;
    }

    return (
        <div className="min-h-screen bg-background">
            <SkipToMainContent />
            <HrdSidebar
                user={session.user}
                permissions={permissions}
                currentTenantId={currentTenant?.id}
                currentTenantName={currentTenant?.name}
                workspaces={workspaces}
                centralLoginHint={!session.user.globalAccountId}
            />
            <SidebarSpacer>
                <main id="main-content" tabIndex={-1} className="min-h-screen">
                    <div className="p-4 md:p-6 lg:p-8">
                        <PathBreadCrumb />
                        <PageGroupTabs
                            groups={filterPageGroups('hrd', permissions)}
                        />
                        {children}
                    </div>
                </main>
            </SidebarSpacer>
        </div>
    );
}
