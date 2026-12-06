'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { canViewPrices } from '@/actions/admin/permissions';
import {
    approveLeaveRequest,
    rejectLeaveRequest,
} from '@/actions/hrd/disciplinary-leave';
import {
    approvePurchaseRequest,
    rejectPurchaseRequest,
} from '@/actions/purchasing/purchasing';
import { prisma } from '@/lib/core/prisma';
import { withTenant } from '@/lib/core/tenant';
import { ValidationError, safeAction } from '@/lib/errors/errors';
import {
    ADMIN_APPROVAL_REASON_MAX_LENGTH,
    type AdminApprovalItem,
    type AdminApprovalKind,
} from '@/lib/mobile/mobile-admin-approval-model';
import { requireMobilePortalAccess } from '@/lib/mobile/mobile-portal-access';
import { readAdminApprovalItems } from '@/services/dashboard/mobile-admin-approval-service';

const ADMIN_APPROVAL_CAPABILITY = 'feature:mobile-admin-approvals' as const;
const ADMIN_MOBILE_PATH = '/mobile/admin';
const MAX_ID_LENGTH = 100;
const STALE_CODE = 'STALE';
const STALE_MESSAGE = 'Sudah diproses di tempat lain';
const STALE_DECISION_CODES = new Set([
    'STALE_STATUS',
    'INVALID_PURCHASE_REQUEST_STATUS',
    'NOT_FOUND',
]);
/** Pesan dari LeaveService.claimPendingRequest; tidak punya kode khusus. */
const LEAVE_ALREADY_PROCESSED_MESSAGE = 'Pengajuan sudah diproses';
const MISSING_REASON_MESSAGE = 'Alasan penolakan PR wajib diisi.';
const INVALID_INPUT_MESSAGE = 'Input persetujuan tidak valid.';
const REASON_TOO_LONG_MESSAGE = `Alasan maksimal ${ADMIN_APPROVAL_REASON_MAX_LENGTH} karakter.`;

const decideAdminApprovalSchema = z
    .object({
        kind: z.enum(['PR', 'LEAVE'], { error: INVALID_INPUT_MESSAGE }),
        id: z
            .string({ error: INVALID_INPUT_MESSAGE })
            .trim()
            .min(1, { error: INVALID_INPUT_MESSAGE })
            .max(MAX_ID_LENGTH, { error: INVALID_INPUT_MESSAGE }),
        decision: z.enum(['APPROVE', 'REJECT'], {
            error: INVALID_INPUT_MESSAGE,
        }),
        reason: z
            .string({ error: INVALID_INPUT_MESSAGE })
            .trim()
            .max(ADMIN_APPROVAL_REASON_MAX_LENGTH, {
                error: REASON_TOO_LONG_MESSAGE,
            })
            .optional(),
    })
    .superRefine((input, ctx) => {
        const isPurchaseReject =
            input.kind === 'PR' && input.decision === 'REJECT';
        if (isPurchaseReject && !input.reason) {
            ctx.addIssue({
                code: 'custom',
                path: ['reason'],
                message: MISSING_REASON_MESSAGE,
            });
        }
    });

type DecisionCommand = z.infer<typeof decideAdminApprovalSchema>;
type ParsedDecision =
    | { success: true; data: DecisionCommand }
    | { success: false; error: string; code: string };
type DecisionOutcome =
    | { success: true }
    | { success: false; error: string; code: string };

async function requireAdminApprovalAccess() {
    return safeAction(async () => {
        await requireMobilePortalAccess('admin', ADMIN_APPROVAL_CAPABILITY);
        return null;
    });
}

async function readCanViewPrices(): Promise<boolean> {
    const result = await canViewPrices();
    return result.success && result.data === true;
}

/** Antrean untuk beranda admin. Harga PR hanya bila canViewPrices mengizinkan. */
export const getAdminApprovalQueue = withTenant(
    async function getAdminApprovalQueue() {
        return safeAction(async () => {
            const access = await requireMobilePortalAccess(
                'admin',
                ADMIN_APPROVAL_CAPABILITY,
            );
            const items: AdminApprovalItem[] = await readAdminApprovalItems(
                prisma,
                {
                    readPurchaseRequests:
                        access.activeModules.includes('PURCHASING'),
                    readLeaveRequests: access.activeModules.includes('HRD'),
                    includeAmounts: await readCanViewPrices(),
                },
            );
            return { items };
        });
    },
);

/**
 * Setujui atau tolak satu PR / izin dari HP. Keputusan didelegasikan ke action
 * desktop agar guard peran, CAS status, dan audit tetap berlaku.
 */
export const decideAdminApproval = withTenant(
    async function decideAdminApproval(input: unknown) {
        const access = await requireAdminApprovalAccess();
        if (!access.success) return access;

        const parsed = parseDecisionInput(input);
        if (!parsed.success) return parsed;

        const outcome = await delegateDecision(parsed.data);
        if (!outcome.success) {
            return toDecisionFailure(parsed.data.kind, outcome);
        }
        revalidatePath(ADMIN_MOBILE_PATH);
        return { success: true as const, data: null };
    },
);

function parseDecisionInput(input: unknown): ParsedDecision {
    const parsed = decideAdminApprovalSchema.safeParse(input);
    if (parsed.success) return { success: true, data: parsed.data };
    const error = new ValidationError(
        parsed.error.issues[0]?.message ?? INVALID_INPUT_MESSAGE,
    );
    return { success: false, error: error.message, code: error.code };
}

async function delegateDecision(
    command: DecisionCommand,
): Promise<DecisionOutcome> {
    if (command.kind === 'PR') {
        return command.decision === 'APPROVE'
            ? approvePurchaseRequest(command.id)
            : rejectPurchaseRequest(command.id, command.reason ?? '');
    }
    return command.decision === 'APPROVE'
        ? approveLeaveRequest(command.id)
        : rejectLeaveRequest(command.id, command.reason);
}

function toDecisionFailure(
    kind: AdminApprovalKind,
    outcome: { error: string; code: string },
): DecisionOutcome {
    if (isStaleOutcome(kind, outcome)) {
        return { success: false, error: STALE_MESSAGE, code: STALE_CODE };
    }
    return { success: false, error: outcome.error, code: outcome.code };
}

function isStaleOutcome(
    kind: AdminApprovalKind,
    outcome: { error: string; code: string },
): boolean {
    if (STALE_DECISION_CODES.has(outcome.code)) return true;
    return (
        kind === 'LEAVE' && outcome.error === LEAVE_ALREADY_PROCESSED_MESSAGE
    );
}
