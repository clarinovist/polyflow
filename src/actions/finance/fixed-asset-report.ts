'use server';

import { z } from 'zod';
import { withTenant } from '@/lib/core/tenant';
import { requireFinanceAccess } from '@/lib/auth/finance-access';
import { safeAction, ValidationError } from '@/lib/errors/errors';
import { parseBusinessDate, toBusinessDateString } from '@/lib/utils/timezone';
import { FixedAssetReportService } from '@/services/finance/fixed-asset-report-service';
import {
    FILTER_ALL,
    type FixedAssetReportFilters,
} from '@/services/finance/fixed-asset-report-builder';

const filtersSchema = z.object({
    asOf: z
        .string()
        .refine(isValidBusinessDate, 'Tanggal posisi tidak valid.')
        .optional(),
    status: z.enum(['ACTIVE', 'ALL']).default('ALL'),
    locationId: z.string().min(1).default(FILTER_ALL),
    accountId: z.string().min(1).default(FILTER_ALL),
});

export type FixedAssetReportInput = z.input<typeof filtersSchema>;

function isValidBusinessDate(value: string): boolean {
    try {
        parseBusinessDate(value);
        return true;
    } catch {
        return false;
    }
}

function parseFilters(input: FixedAssetReportInput): FixedAssetReportFilters {
    const parsed = filtersSchema.safeParse(input ?? {});
    if (!parsed.success) {
        throw new ValidationError(
            parsed.error.issues[0]?.message ?? 'Filter laporan tidak valid.',
        );
    }
    return {
        ...parsed.data,
        asOf: parsed.data.asOf ?? toBusinessDateString(new Date()),
    };
}

export const getFixedAssetReport = withTenant(
    async function getFixedAssetReport(input: FixedAssetReportInput = {}) {
        return safeAction(async () => {
            await requireFinanceAccess();
            const filters = parseFilters(input);
            return FixedAssetReportService.getFixedAssetReport(filters);
        });
    },
);
