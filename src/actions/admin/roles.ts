'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { revalidatePath } from 'next/cache';
import { logger } from '@/lib/config/logger';
import { safeAction, BusinessRuleError } from '@/lib/errors/errors';
import { requireAuth } from '@/lib/tools/auth-checks';
import {
    assertHasAnyRole,
    EMPLOYEE_EDITOR_ROLES,
} from '@/lib/auth/role-guards';

const DEFAULT_JOB_ROLES = ['OPERATOR', 'HELPER', 'PACKER', 'MANAGER'];

export const getJobRoles = withTenant(async function getJobRoles() {
    return safeAction(async () => {
        await requireAuth();
        try {
            let roles = await prisma.jobRole.findMany({
                orderBy: { name: 'asc' },
            });

            if (roles.length === 0) {
                await prisma.jobRole.createMany({
                    data: DEFAULT_JOB_ROLES.map((name) => ({ name })),
                    skipDuplicates: true,
                });
                roles = await prisma.jobRole.findMany({
                    orderBy: { name: 'asc' },
                });
            }

            return roles;
        } catch (error) {
            logger.error('Gagal mengambil peran pekerjaan', {
                error,
                module: 'RoleActions',
            });
            throw new BusinessRuleError('Gagal mengambil peran pekerjaan');
        }
    });
});

export const createJobRole = withTenant(async function createJobRole(
    name: string,
) {
    return safeAction(async () => {
        const session = await requireAuth();
        assertHasAnyRole(
            session.user,
            EMPLOYEE_EDITOR_ROLES,
            'Hanya admin, HRD, atau produksi yang dapat menambah peran pekerjaan.',
        );
        try {
            const role = await prisma.jobRole.create({
                data: { name },
            });
            revalidatePath('/dashboard/employees');
            revalidatePath('/production/resources');
            return role;
        } catch (error) {
            logger.error('Gagal membuat peran pekerjaan', {
                error,
                roleName: name,
                module: 'RoleActions',
            });
            throw new BusinessRuleError('Gagal membuat peran pekerjaan');
        }
    });
});
