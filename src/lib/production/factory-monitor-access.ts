import { isPathAllowedByResources } from '@/lib/auth/access-policy';
import { hasRole } from '@/lib/auth/roles';
import { AuthorizationError } from '@/lib/errors/errors';

export type FactoryMonitorUser = {
    role?: string;
    roles?: string[];
    isSuperAdmin?: boolean;
    allowedResources?: string[] | 'ALL';
};

const FACTORY_MONITOR_RESOURCES = [
    '/production/daily',
    '/warehouse/inventory',
    '/purchasing/requests',
    '/purchasing/orders',
];

/** UI gating only: every server read is re-checked by assertFactoryMonitorAccess. */
export function canViewFactoryMonitor(user: FactoryMonitorUser): boolean {
    return hasRole(user, 'ADMIN') || hasRole(user, 'FACTORY_MANAGER');
}

export function assertFactoryMonitorAccess(
    user: FactoryMonitorUser,
    permissions: string[] | 'ALL',
) {
    if (hasRole(user, 'ADMIN')) return;
    if (!hasRole(user, 'FACTORY_MANAGER')) {
        throw new AuthorizationError(
            'Hanya kepala pabrik atau admin yang dapat melihat ringkasan eksekutif.',
        );
    }

    if (
        FACTORY_MONITOR_RESOURCES.some(
            (resource) => !isPathAllowedByResources(resource, permissions),
        )
    ) {
        throw new AuthorizationError(
            'Izin monitoring eksekutif kepala pabrik belum lengkap.',
        );
    }
}
