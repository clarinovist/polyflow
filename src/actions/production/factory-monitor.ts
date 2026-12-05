'use server';

import { getTenantDbFromContext } from '@/lib/core/prisma';
import { withTenant } from '@/lib/core/tenant';
import { BusinessRuleError, safeAction } from '@/lib/errors/errors';
import { requireMobilePortalAccess } from '@/lib/mobile/mobile-portal-access';
import {
    assertFactoryMonitorAccess,
    type FactoryMonitorUser,
} from '@/lib/production/factory-monitor-access';
import { requireAuth } from '@/lib/tools/auth-checks';
import { serializeData } from '@/lib/utils/utils';
import { assertFactoryMonitorDays } from '@/services/production/factory-monitor/range-days';
import { readFactoryMonitorTrends } from '@/services/production/factory-monitor/reader';

export const getFactoryMonitorTrends = withTenant(
    async function getFactoryMonitorTrends(input: { days: number }) {
        return safeAction(async () => {
            const session = await requireAuth();
            const access = await requireMobilePortalAccess(
                'production-supervisor',
            );
            const permissions =
                access.permissions === 'ALL' ? 'ALL' : [...access.permissions];
            assertFactoryMonitorAccess(
                session.user as FactoryMonitorUser,
                permissions,
            );
            assertFactoryMonitorDays(input?.days);
            const db = getTenantDbFromContext();
            if (!db) {
                throw new BusinessRuleError(
                    'Konteks tenant monitor pabrik tidak tersedia.',
                );
            }
            return serializeData(
                await readFactoryMonitorTrends(db, { days: input.days }),
            );
        });
    },
);
