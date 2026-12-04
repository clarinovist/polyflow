'use server';

import { withTenant } from '@/lib/core/tenant';
import { requireFinanceAccess } from '@/lib/auth/finance-access';
import { safeAction } from '@/lib/errors/errors';
import { serializeData } from '@/lib/utils/utils';
import { getProductMarginReport as getProductMarginReportService } from '@/services/finance/product-margin-service';

/** Read-only margin per product from the posted GL (same range as Laba Rugi). */
export const getProductMarginReport = withTenant(
    async function getProductMarginReport(startDate: Date, endDate: Date) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const data = await getProductMarginReportService(
                new Date(startDate),
                new Date(endDate),
            );
            return serializeData(data);
        });
    },
);
