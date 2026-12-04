import { auth } from '@/auth';
import { getExecutiveStats } from '@/actions/dashboard/dashboard';
import { getMyPermissions } from '@/actions/admin/permissions';
import DashboardClient from './DashboardClient';
import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { serializeData } from '@/lib/utils/utils';
import { getTenantActiveModules } from '@/lib/auth/access-policy';
import { getDashboardPresentation } from '@/lib/dashboard/role-dashboard-config';
import { getUserRoles, hasRole } from '@/lib/auth/roles';
import { canSeeHppPriceSimulatorShortcut } from '@/lib/auth/hpp-price-simulator-visibility';

export default async function DashboardPage() {
    const session = await auth();
    const stats = await getExecutiveStats();
    const permissionsRes = await getMyPermissions();

    const sessionAllowed =
        (session?.user as { allowedResources?: string[] } | undefined)
            ?.allowedResources || [];
    const permissions: string[] | 'ALL' =
        permissionsRes.success && permissionsRes.data
            ? permissionsRes.data
            : sessionAllowed.length > 0
              ? sessionAllowed
              : [];

    const userName = session?.user?.name || session?.user?.email || 'Pengguna';
    const userRole =
        (session?.user as { role?: string } | undefined)?.role || 'ADMIN';
    const canUseHppPriceSimulator = session?.user
        ? canSeeHppPriceSimulatorShortcut(
              permissions,
              getUserRoles(session.user),
          )
        : false;
    // Kepala pabrik melihat ringkasan kehadiran tim (baca-saja, owner 2026-12-04).
    // Admin/Finance/HRD sudah melihatnya di /hrd.
    const showAttendanceOverview = session?.user
        ? hasRole(session.user, 'FACTORY_MANAGER')
        : false;

    const dashboard = (
        <DashboardClient
            stats={serializeData(
                stats.success && stats.data ? stats.data : null,
            )}
            userName={userName}
            userRole={userRole}
            permissions={permissions}
            canUseHppPriceSimulator={canUseHppPriceSimulator}
            activeModules={getTenantActiveModules()}
            presentation={getDashboardPresentation(new Date())}
        />
    );

    if (!showAttendanceOverview) return dashboard;

    return (
        <div className="space-y-6">
            {dashboard}
            <HrdAttendanceOverview showRecapLink={false} />
        </div>
    );
}
