import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantRoute } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { ProductionExecutionService } from '@/services/production/execution-service';
import { productionOutputSchema } from '@/lib/schemas/production';
import { requireModuleOrNextResponse } from '@/lib/modules/guard';
import { requireApiAuth } from '@/lib/tools/api-auth';
import { PRODUCTION_REPORT_ROLES } from '@/lib/auth/role-guards';

// We expect an array of valid production output objects
const bulkDailyReportSchema = z.array(productionOutputSchema);

export const POST = withTenantRoute(async function POST(req: NextRequest) {
    try {
        // ── Module entitlement guard ──
        const denied = await requireModuleOrNextResponse('PRODUCTION');
        if (denied) return denied;

        // Auth strategy: accept EITHER a valid API key (for device/machine integrations)
        // OR a logged-in user with a production role.
        const authHeader = req.headers.get('authorization');
        const apiKey = process.env.API_SECRET_KEY;
        const hasValidApiKey = apiKey && authHeader === `Bearer ${apiKey}`;

        if (!hasValidApiKey) {
            const guard = await requireApiAuth(req, [
                ...PRODUCTION_REPORT_ROLES,
                'ADMIN',
            ]);
            if (guard.response) return guard.response;
        }

        const body = await req.json();

        // Validate the incoming payload
        const parseResult = bulkDailyReportSchema.safeParse(body);
        if (!parseResult.success) {
            return NextResponse.json(
                {
                    error: 'Invalid request body',
                    details: parseResult.error.format(),
                },
                { status: 400 },
            );
        }

        const reports = parseResult.data;
        const results = [];
        const errors = [];

        // Note: For large bulks, we might want to do this concurrently,
        // but executing sequentially ensures we don't hit DB connection pool limits
        // and makes debugging simpler.
        for (let i = 0; i < reports.length; i++) {
            const report = reports[i];
            try {
                // Validate shift belongs to the same production order (defense-in-depth)
                const validShift = await prisma.productionShift.findFirst({
                    where: {
                        id: report.shiftId,
                        productionOrderId: report.productionOrderId,
                    },
                    select: { id: true },
                });
                if (!validShift) {
                    errors.push({
                        index: i,
                        error: `Shift tidak valid untuk SPK ini. Pilih shift yang terdaftar di SPK.`,
                    });
                    continue;
                }

                // Determine a generic system user footprint or omit userId to use internal automated logic
                // Using the addProductionOutput method which handles stock updates, backflush, scrap generation, etc.
                await ProductionExecutionService.addProductionOutput(report);
                results.push({ index: i, status: 'success' });
            } catch (error: unknown) {
                console.error(
                    `Error processing report shift entry ${i}:`,
                    error,
                );
                errors.push({
                    index: i,
                    error:
                        (error as Error).message || 'Failed to process report',
                });
            }
        }

        if (errors.length > 0) {
            return NextResponse.json(
                {
                    message: 'Partial success',
                    results,
                    errors,
                },
                { status: 207 },
            ); // 207 Multi-Status
        }

        return NextResponse.json({
            message: 'Successfully processed daily reports',
            count: results.length,
        });
    } catch (error: unknown) {
        console.error('API Error /api/production/daily-report:', error);
        return NextResponse.json(
            { error: 'Internal Server Error' },
            { status: 500 },
        );
    }
});
