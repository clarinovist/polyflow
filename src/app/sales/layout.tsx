import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { SalesSidebar } from '@/components/sales/sales-sidebar';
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

export default async function SalesLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const session = await auth();

    if (!session?.user) {
        redirect('/login');
    }

    // ── Entitlement gate: tenant must own the Sales module ──
    if (!hasWorkspaceEntitlement('sales')) {
        redirect('/error?error=ModuleNotEntitled');
    }

    const reqHeaders = await headers();
    const pathname = reqHeaders.get('x-pathname') || '/sales';

    // Prefer fresh DB permissions for layout gates; fall back to JWT snapshot.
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

    if (!canAccessWorkspace(userForPolicy, 'sales', pathname)) {
        redirect('/dashboard?error=Unauthorized');
    }

    if (!hasWorkspaceResourceAccess(permissions, 'sales')) {
        redirect('/dashboard?error=Unauthorized');
    }

    // Nested-only grants (e.g. only /sales/quotations): bounce root → preferred page
    if (
        pathname === '/sales' &&
        permissions !== 'ALL' &&
        !permissions.includes('/sales')
    ) {
        redirect(getPreferredWorkspaceLanding('sales', permissions));
    }

    // Defense in depth: deny deep paths not covered by any granted resource
    if (
        permissions !== 'ALL' &&
        pathname !== '/sales' &&
        !isPathAllowedByResources(pathname, permissions)
    ) {
        redirect(getPreferredWorkspaceLanding('sales', permissions));
    }

    return (
        <div className="min-h-screen bg-background print:min-h-0 print:bg-white">
            <SkipToMainContent />
            <div className="print:hidden">
                <SalesSidebar
                    user={session.user}
                    permissions={permissions}
                    currentTenantId={currentTenant?.id}
                    currentTenantName={currentTenant?.name}
                    workspaces={workspaces}
                    centralLoginHint={!session.user.globalAccountId}
                />
            </div>
            <SidebarSpacer className="print:ml-0!">
                <main
                    id="main-content"
                    tabIndex={-1}
                    className="min-h-screen print:min-h-0"
                >
                    <div className="p-4 md:p-6 lg:p-8 print:p-0">
                        <header className="mb-4 flex items-center gap-4 print:hidden">
                            <PathBreadCrumb className="mb-0 min-w-0" />
                            <div
                                id="sales-assistant-desktop"
                                className="ml-auto hidden shrink-0 lg:flex print:hidden"
                            />
                        </header>
                        <PageGroupTabs
                            groups={filterPageGroups('sales', permissions)}
                        />
                        {children}
                    </div>
                </main>
            </SidebarSpacer>
        </div>
    );
}
