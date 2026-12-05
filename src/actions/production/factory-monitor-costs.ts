'use server';

import { withTenant } from '@/lib/core/tenant';
import { getTenantDbFromContext } from '@/lib/core/prisma';
import {
    safeAction,
    AuthorizationError,
    BusinessRuleError,
} from '@/lib/errors/errors';
import { requireAuth } from '@/lib/tools/auth-checks';
import { serializeData } from '@/lib/utils/utils';
import { hasRole, type RoleBearer } from '@/lib/auth/roles';
import { requireMobilePortalAccess } from '@/lib/mobile/mobile-portal-access';
import {
    DEFAULT_COST_MONTHS,
    readFactoryMonitorCosts,
} from '@/services/production/factory-monitor/cost-trends';

interface FactoryMonitorCostsInput {
    months?: number;
}

function assertAdminCostAccess(user: RoleBearer): void {
    if (!hasRole(user, 'ADMIN')) {
        throw new AuthorizationError(
            'Biaya produksi per unit hanya untuk admin.',
        );
    }
}

/**
 * Admin-only HPP per unit for the factory monitor. The role check runs before
 * any portal or cost read, so Kepala Pabrik never receives rupiah.
 */
export const getFactoryMonitorCosts = withTenant(
    async function getFactoryMonitorCosts(input?: FactoryMonitorCostsInput) {
        return safeAction(async () => {
            const session = await requireAuth();
            assertAdminCostAccess(session.user);
            await requireMobilePortalAccess('production-supervisor');
            const db = getTenantDbFromContext();
            if (!db) {
                throw new BusinessRuleError(
                    'Konteks tenant Production Mobile tidak tersedia.',
                );
            }
            const costs = await readFactoryMonitorCosts(db, {
                months: input?.months ?? DEFAULT_COST_MONTHS,
            });
            return serializeData(costs);
        });
    },
);
