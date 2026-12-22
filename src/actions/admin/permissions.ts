'use server';

import { withTenant } from '@/lib/core/tenant';
import { auth } from '@/auth';
import { prisma } from '@/lib/core/prisma';
import { Role } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { logger } from '@/lib/config/logger';
import {
    safeAction,
    BusinessRuleError,
    AuthorizationError,
} from '@/lib/errors/errors';
import { getUserRoles, hasRole, isTenantAdmin } from '@/lib/auth/roles';
import {
    getCachedPermissions,
    invalidatePermissionsCache,
    permissionsCacheKey,
} from '@/lib/auth/permissions-cache';
import { getTenantIdFromContext } from '@/lib/core/prisma';

async function checkAdmin() {
    const session = await auth();
    if (!session?.user || !isTenantAdmin(session.user)) {
        throw new AuthorizationError('Unauthorized: Admin access required');
    }

    if (session.user.id) {
        const currentUser = await prisma.user.findUnique({
            where: { id: session.user.id },
            select: { isActive: true },
        });
        if (!currentUser?.isActive) {
            throw new AuthorizationError(
                'Unauthorized: User account is inactive',
            );
        }
    }

    return session;
}

export const getRolePermissions = withTenant(async function getRolePermissions(
    targetRole: Role,
) {
    return safeAction(async () => {
        try {
            await checkAdmin();
            const permissions = await prisma.rolePermission.findMany({
                where: { role: targetRole },
            });

            // ── Entitlement boundary: filter out permissions for modules
            // the tenant does not own. ──
            const { resolvePermissionToModule } =
                await import('@/lib/modules/module-registry');
            const { hasTenantModule } =
                await import('@/lib/modules/tenant-entitlements');

            const filtered: typeof permissions = [];
            for (const p of permissions) {
                if (p.resource.startsWith('feature:')) {
                    filtered.push(p);
                    continue;
                }
                const moduleKey = resolvePermissionToModule(p.resource);
                if (!moduleKey || moduleKey === 'CORE') {
                    filtered.push(p);
                    continue;
                }
                const entitled = await hasTenantModule(moduleKey);
                if (entitled) {
                    filtered.push(p);
                }
            }

            return filtered;
        } catch (error) {
            if (error instanceof AuthorizationError) throw error;
            logger.error('Gagal mengambil izin', {
                error,
                targetRole,
                module: 'PermissionActions',
            });
            throw new BusinessRuleError('Gagal mengambil izin');
        }
    });
});

export const updatePermission = withTenant(async function updatePermission(
    targetRole: Role,
    resource: string,
    canAccess: boolean,
) {
    return safeAction(async () => {
        try {
            await checkAdmin();

            // ── Entitlement boundary: block permission changes for modules
            // the tenant does not own. CORE is always allowed. ──
            if (!resource.startsWith('feature:')) {
                const { resolvePermissionToModule } =
                    await import('@/lib/modules/module-registry');
                const { hasTenantModule } =
                    await import('@/lib/modules/tenant-entitlements');
                const moduleKey = resolvePermissionToModule(resource);
                if (moduleKey && moduleKey !== 'CORE') {
                    const entitled = await hasTenantModule(moduleKey);
                    if (!entitled) {
                        throw new BusinessRuleError(
                            `Tidak dapat mengubah izin untuk modul "${moduleKey}" — modul tidak aktif untuk tenant ini.`,
                        );
                    }
                }
            }

            await prisma.rolePermission.upsert({
                where: {
                    role_resource: {
                        role: targetRole,
                        resource: resource,
                    },
                },
                update: { canAccess },
                create: {
                    role: targetRole,
                    resource,
                    canAccess,
                },
            });

            // Module-root toggle: cascade to nested resources so Access Control matrix
            // stays consistent (e.g. uncheck Stok `/warehouse` also clears
            // `/warehouse/inventory` grants from default seeds).
            if (!resource.startsWith('feature:')) {
                if (!canAccess) {
                    await prisma.rolePermission.updateMany({
                        where: {
                            role: targetRole,
                            resource: { startsWith: `${resource}/` },
                        },
                        data: { canAccess: false },
                    });
                } else if (resource === '/warehouse') {
                    // Ensure inventory landing exists when Stok module is granted to roles
                    // that commonly need stock lookup (aligned with DEFAULT_PERMISSIONS).
                    await prisma.rolePermission.upsert({
                        where: {
                            role_resource: {
                                role: targetRole,
                                resource: '/warehouse/inventory',
                            },
                        },
                        update: { canAccess: true },
                        create: {
                            role: targetRole,
                            resource: '/warehouse/inventory',
                            canAccess: true,
                        },
                    });
                }
            }

            revalidatePath('/dashboard/settings');
            revalidatePath('/dashboard');
            revalidatePath('/warehouse');
            revalidatePath('/sales');
            revalidatePath('/production');
            revalidatePath('/purchasing');
            revalidatePath('/finance');
            revalidatePath('/hrd');
            revalidatePath('/maklon');
            // Role permission changed — drop cached permission sets.
            invalidatePermissionsCache();
            return null;
        } catch (error) {
            if (error instanceof AuthorizationError) throw error;
            logger.error('Gagal memperbarui izin', {
                error,
                targetRole,
                resource,
                module: 'PermissionActions',
            });
            throw new BusinessRuleError('Gagal memperbarui izin');
        }
    });
});

/**
 * Bulk module-root toggle for the Access Control tree UI: "select all" checks
 * the module root plus every descendant resource in one call (plan section 6.5).
 * Unchecking still goes through `updatePermission` (single-resource cascade).
 */
export const updatePermissionsBulk = withTenant(
    async function updatePermissionsBulk(
        targetRole: Role,
        resources: string[],
        canAccess: boolean,
    ) {
        return safeAction(async () => {
            try {
                await checkAdmin();

                // ── Entitlement boundary: filter out resources for modules
                // the tenant does not own. ──
                const { resolvePermissionToModule } =
                    await import('@/lib/modules/module-registry');
                const { hasTenantModule } =
                    await import('@/lib/modules/tenant-entitlements');

                const allowedResources: string[] = [];
                for (const resource of resources) {
                    if (resource.startsWith('feature:')) {
                        allowedResources.push(resource);
                        continue;
                    }
                    const moduleKey = resolvePermissionToModule(resource);
                    if (!moduleKey || moduleKey === 'CORE') {
                        allowedResources.push(resource);
                        continue;
                    }
                    const entitled = await hasTenantModule(moduleKey);
                    if (entitled) {
                        allowedResources.push(resource);
                    }
                }

                if (allowedResources.length === 0) {
                    throw new BusinessRuleError(
                        'Tidak ada resource yang dapat diubah — modul tidak aktif untuk tenant ini.',
                    );
                }

                await Promise.all(
                    allowedResources.map((resource) =>
                        prisma.rolePermission.upsert({
                            where: {
                                role_resource: { role: targetRole, resource },
                            },
                            update: { canAccess },
                            create: { role: targetRole, resource, canAccess },
                        }),
                    ),
                );

                revalidatePath('/dashboard/settings');
                revalidatePath('/dashboard');
                revalidatePath('/warehouse');
                revalidatePath('/sales');
                revalidatePath('/production');
                revalidatePath('/purchasing');
                revalidatePath('/finance');
                revalidatePath('/hrd');
                revalidatePath('/maklon');
                // Role permissions changed — drop cached permission sets so
                // all users of this tenant re-read them on next navigation.
                invalidatePermissionsCache();
                return null;
            } catch (error) {
                if (error instanceof AuthorizationError) throw error;
                logger.error('Failed to bulk update permissions', {
                    error,
                    targetRole,
                    resources,
                    module: 'PermissionActions',
                });
                throw new BusinessRuleError('Gagal memperbarui izin');
            }
        });
    },
);

async function seedDefaultPermissionsInternal(
    targetRole: Role,
    defaultResources: string[],
) {
    if (defaultResources.length === 0) return;

    const existingPermissions = await prisma.rolePermission.findMany({
        where: {
            role: targetRole,
            resource: {
                in: defaultResources,
            },
        },
        select: {
            resource: true,
        },
    });

    const existingResourcesSet = new Set(
        existingPermissions.map((p: { resource: string }) => p.resource),
    );

    const missingResources = defaultResources.filter(
        (r) => !existingResourcesSet.has(r),
    );

    if (missingResources.length > 0) {
        await prisma.rolePermission.createMany({
            data: missingResources.map((resource) => ({
                role: targetRole,
                resource,
                canAccess: true,
            })),
            skipDuplicates: true,
        });
    }
}
const DEFAULT_PERMISSIONS: Record<Role, string[]> = {
    ADMIN: [],
    WAREHOUSE: ['/warehouse', '/kiosk'],
    PRODUCTION: [
        '/dashboard',
        '/production/orders',
        '/production/analytics',
        '/dashboard/boms',
        '/dashboard/machines',
        '/dashboard/employees',
        '/dashboard/products',
        '/kiosk',
        '/warehouse',
        '/production',
        '/production/machines',
        '/production/inventory',
        '/production/resources',
        '/production/history',
        '/production/costing',
    ],
    PLANNING: [
        '/dashboard',
        '/production/orders',
        '/dashboard/boms',
        '/production',
        '/purchasing',
        '/purchasing/orders',
        '/warehouse/inventory',
        '/warehouse/analytics',
        '/warehouse/inventory/aging',
        '/dashboard/products',
        '/production/mrp',
        '/production/schedule',
        '/production',
        '/maklon',
    ],
    SALES: [
        '/dashboard',
        '/sales',
        '/sales/orders',
        '/sales/invoices',
        '/sales/deliveries',
        '/sales/delivery-schedules',
        '/sales/returns',
        '/sales/reports/sales-performance',
        '/sales/mobile',
        '/field/sales',
        '/dashboard/products',
        '/sales/customers',
        // Granular Access Control (2026-07-20): inventory lookup only, not full
        // warehouse ops. Admin must explicitly grant "/warehouse" for full Stok.
        '/warehouse/inventory',
    ],
    FINANCE: [
        '/dashboard',
        '/finance',
        '/finance/reports',
        '/finance/journals',
        '/finance/coa',
        '/finance/periods',
        '/finance/assets',
        '/finance/budgeting',
        '/sales/invoices',
        '/finance/invoices',
        '/hrd',
    ],
    PROCUREMENT: [
        '/dashboard',
        '/purchasing',
        '/purchasing/orders',
        '/purchasing/requests',
        '/purchasing/invoices',
        '/purchasing/returns',
        '/purchasing/suppliers',
        '/purchasing/analytics',
        '/dashboard/products',
        '/warehouse/inventory',
        '/maklon',
    ],
    HRD: [
        '/dashboard',
        '/dashboard/employees',
        '/hrd',
        '/hrd/attendance',
        '/hrd/alerts',
        '/hrd/payroll',
        '/hrd/payroll-monthly',
        '/hrd/bpjs',
        '/hrd/piece-rates',
        '/hrd/loans',
        '/hrd/leave',
        '/hrd/overtime',
        '/hrd/shifts',
        '/hrd/holidays',
        '/hrd/disciplinary',
    ],
    MARKETING: [
        '/dashboard',
        '/sales',
        '/sales/orders',
        '/sales/invoices',
        '/sales/deliveries',
        '/sales/delivery-schedules',
        '/sales/returns',
        '/sales/reports/sales-performance',
        '/dashboard/products',
        '/sales/customers',
        '/warehouse/inventory',
    ],
    // Read-only lintas bagian. Sengaja tanpa '/production' polos agar
    // /production/costing (HPP/biaya) tetap tertutup, dan tanpa hak finance,
    // HRD, margin sales, atau transaksi inventori/purchasing.
    FACTORY_MANAGER: [
        '/dashboard',
        '/production/daily',
        '/production/orders',
        '/production/schedule',
        '/production/machines',
        '/production/maintenance',
        '/production/inventory',
        '/production/history',
        '/production/daily-report',
        '/production/output-report',
        '/production/packing-monthly',
        '/production/analytics',
        '/warehouse/inventory',
        '/purchasing/requests',
        '/purchasing/orders',
    ],
};

export const getMyPermissions = withTenant(async function getMyPermissions() {
    return safeAction(async () => {
        const session = await auth();
        if (!session?.user) return [];

        const userId = session.user.id;
        if (!userId) return [];

        const currentUser = await prisma.user.findUnique({
            where: { id: userId },
            select: { isActive: true },
        });
        if (!currentUser?.isActive) return [];

        // Short-TTL cache: layouts call this on every navigation and the
        // loader fans out 3-5 queries. Invalidation sites: updatePermission /
        // updatePermissionsBulk (below) and user role/isActive mutations in
        // admin/users.ts. Worst-case staleness after a missed invalidation:
        // 60s (see permissions-cache.ts header).
        const tenantId = getTenantIdFromContext() ?? 'no-tenant';
        return getCachedPermissions(
            permissionsCacheKey(tenantId, userId),
            async () => {
                if (hasRole(session.user, 'ADMIN')) {
                    return 'ALL';
                }

                const userRoles = getUserRoles(session.user) as Role[];

                for (const r of userRoles) {
                    const count = await prisma.rolePermission.count({
                        where: { role: r },
                    });

                    if (count === 0) {
                        const defaults = DEFAULT_PERMISSIONS[r];
                        if (defaults && defaults.length > 0) {
                            await seedDefaultPermissionsInternal(r, defaults);
                        }
                    }
                }

                const permissions = await prisma.rolePermission.findMany({
                    where: {
                        role: { in: userRoles },
                        canAccess: true,
                    },
                    select: { resource: true },
                });

                return [
                    ...new Set(
                        permissions.map(
                            (p: { resource: string }) => p.resource,
                        ),
                    ),
                ];
            },
        );
    });
});

async function readMyExplicitFeaturePermissions() {
    const session = await auth();
    if (!session?.user?.id) return [];

    const currentUser = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { isActive: true },
    });
    if (!currentUser?.isActive) return [];

    const userRoles = getUserRoles(session.user) as Role[];
    if (userRoles.length === 0) return [];

    const permissions = await prisma.rolePermission.findMany({
        where: {
            role: { in: userRoles },
            resource: { startsWith: 'feature:' },
            canAccess: true,
        },
        select: { resource: true },
    });

    return [...new Set(permissions.map((permission) => permission.resource))];
}

export const getMyExplicitFeaturePermissions = withTenant(
    async function getMyExplicitFeaturePermissions() {
        return safeAction(readMyExplicitFeaturePermissions);
    },
);

export const canViewPrices = withTenant(async function canViewPrices() {
    return safeAction(async () => {
        const session = await auth();
        if (!session?.user) return false;

        // Fail-closed: session tanpa user.id tidak bisa diverifikasi keaktifannya,
        // jadi tolak — sejajar dengan getMyPermissions. Sebelumnya cek isActive
        // dilewati sepenuhnya saat id kosong, sehingga user non-aktif masih bisa
        // lolos ke pengecekan role di bawah.
        const userId = session.user.id;
        if (!userId) return false;

        const currentUser = await prisma.user.findUnique({
            where: { id: userId },
            select: { isActive: true },
        });
        if (!currentUser?.isActive) return false;

        if (hasRole(session.user, 'ADMIN')) return true;

        const userRoles = getUserRoles(session.user) as Role[];
        const permission = await prisma.rolePermission.findFirst({
            where: {
                role: { in: userRoles },
                resource: 'feature:view-prices',
                canAccess: true,
            },
        });

        return !!permission;
    });
});
