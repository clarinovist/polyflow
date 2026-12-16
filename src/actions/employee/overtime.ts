'use server';

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma as db } from '@/lib/core/prisma';
import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { OvertimeRequestService } from '@/services/hrd/overtime-request-service';
import {
    parseOvertimeInput,
    type OvertimeRequestInput,
} from '@/services/hrd/overtime-request-rules';

/**
 * Self-service lembur dari HP: employeeId selalu dari session, input client
 * di-whitelist per field. Status PENDING sampai HRD menyetujui.
 */

const DEFAULT_LIST_LIMIT = 5;
const MAX_LIST_LIMIT = 20;
const CREATE_FAILED_MESSAGE =
    'Gagal mengirim pengajuan lembur. Silakan coba lagi.';

function toUserMessage(error: unknown): string {
    if (error instanceof BusinessRuleError || error instanceof NotFoundError) {
        return error.message;
    }
    return CREATE_FAILED_MESSAGE;
}

export const listMyOvertimeRequests = withTenant(
    async function listMyOvertimeRequests(limit?: number) {
        try {
            const session = await requireEmployeeSession();
            if (!session) return { success: false, error: 'Unauthorized' };
            const safeLimit =
                typeof limit === 'number' && Number.isFinite(limit)
                    ? Math.min(MAX_LIST_LIMIT, Math.max(1, Math.floor(limit)))
                    : DEFAULT_LIST_LIMIT;
            const data = await OvertimeRequestService.listMine(
                db,
                session.employeeId,
                safeLimit,
            );
            return { success: true, data };
        } catch {
            return { success: false, error: 'Gagal memuat pengajuan lembur' };
        }
    },
);

export const createMyOvertimeRequest = withTenant(
    async function createMyOvertimeRequest(input: OvertimeRequestInput) {
        try {
            const session = await requireEmployeeSession();
            if (!session) return { success: false, error: 'Unauthorized' };
            const safeInput = parseOvertimeInput(input);
            const created = await OvertimeRequestService.create(db, {
                employeeId: session.employeeId,
                input: safeInput,
                source: 'SELF_SERVICE',
            });
            revalidatePath('/my/absensi');
            revalidatePath('/hrd/overtime');
            return { success: true, data: { id: created.id } };
        } catch (e) {
            return { success: false, error: toUserMessage(e) };
        }
    },
);
