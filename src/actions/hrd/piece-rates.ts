'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import { MachineType } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { safeAction, BusinessRuleError } from '@/lib/errors/errors';
import { logger } from '@/lib/config/logger';
import { requireHrdApprover, requireHrdFinance } from '@/lib/auth/hrd-access';
import { logActivity } from '@/lib/tools/audit';

const ALL_MACHINE_TYPES = Object.values(MachineType);

type RateStatus = 'ACTIVE' | 'INACTIVE';

type TierFields = {
    tierThresholdKg: number | null;
    upperRatePerKg: number | null;
};

type RateWrite = TierFields & {
    machineType: MachineType;
    ratePerKg: number;
    status: RateStatus;
};

function toNullableNumber(value: unknown): number | null {
    return value == null ? null : Number(value);
}

/** Batas dan tarif mulai batas: keduanya kosong (tarif flat), atau keduanya > 0 (bertingkat). */
function resolveTierFields(input: Partial<TierFields>): TierFields {
    const threshold = input.tierThresholdKg ?? null;
    const upper = input.upperRatePerKg ?? null;
    if (threshold === null && upper === null) {
        return { tierThresholdKg: null, upperRatePerKg: null };
    }
    if (threshold !== null && upper !== null && threshold > 0 && upper > 0) {
        return { tierThresholdKg: threshold, upperRatePerKg: upper };
    }
    throw new BusinessRuleError(
        'Batas kg dan tarif mulai batas harus diisi berdua dengan angka lebih dari 0, atau dikosongkan untuk tarif flat',
    );
}

/** Upsert tarif + audit (rate lama -> baru) dalam satu transaksi. */
async function upsertRateWithAudit(userId: string, write: RateWrite) {
    const { machineType, ratePerKg, status, tierThresholdKg, upperRatePerKg } =
        write;
    return prisma.$transaction(async (tx) => {
        const before = await tx.processPieceRate.findUnique({
            where: { machineType },
        });
        const saved = await tx.processPieceRate.upsert({
            where: { machineType },
            create: {
                machineType,
                ratePerKg,
                status,
                tierThresholdKg,
                upperRatePerKg,
            },
            update: { ratePerKg, status, tierThresholdKg, upperRatePerKg },
        });
        const oldRate = before ? Number(before.ratePerKg) : null;
        await logActivity({
            userId,
            action: 'PIECE_RATE_UPSERTED',
            entityType: 'ProcessPieceRate',
            entityId: saved.id,
            details: `Tarif borongan ${machineType}: ${oldRate ?? 'baru'} -> ${ratePerKg} /kg`,
            changes: {
                machineType,
                ratePerKg: { from: oldRate, to: ratePerKg },
                status: { from: before?.status ?? null, to: status },
                tierThresholdKg: {
                    from: toNullableNumber(before?.tierThresholdKg),
                    to: tierThresholdKg,
                },
                upperRatePerKg: {
                    from: toNullableNumber(before?.upperRatePerKg),
                    to: upperRatePerKg,
                },
            },
            tx,
        });
        return saved;
    });
}

export const listProcessPieceRates = withTenant(
    async function listProcessPieceRates() {
        return safeAction(async () => {
            await requireHrdFinance();
            const rows = await prisma.processPieceRate.findMany({
                orderBy: { machineType: 'asc' },
            });
            const byType = new Map(rows.map((r) => [r.machineType, r]));
            return ALL_MACHINE_TYPES.map((machineType) => {
                const row = byType.get(machineType);
                return {
                    id: row?.id ?? null,
                    machineType,
                    ratePerKg: row ? Number(row.ratePerKg) : 0,
                    status: row?.status ?? 'INACTIVE',
                    tierThresholdKg: toNullableNumber(row?.tierThresholdKg),
                    upperRatePerKg: toNullableNumber(row?.upperRatePerKg),
                };
            });
        });
    },
);

export const upsertProcessPieceRate = withTenant(
    async function upsertProcessPieceRate(input: {
        machineType: MachineType;
        ratePerKg: number;
        status?: RateStatus;
        tierThresholdKg?: number | null;
        upperRatePerKg?: number | null;
    }) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            try {
                if (!ALL_MACHINE_TYPES.includes(input.machineType)) {
                    throw new BusinessRuleError('Tipe mesin tidak valid');
                }
                if (input.ratePerKg < 0) {
                    throw new BusinessRuleError('Rate /kg tidak boleh negatif');
                }
                const status =
                    input.status ??
                    (input.ratePerKg > 0 ? 'ACTIVE' : 'INACTIVE');
                const row = await upsertRateWithAudit(session.user.id, {
                    machineType: input.machineType,
                    ratePerKg: input.ratePerKg,
                    status,
                    ...resolveTierFields(input),
                });
                revalidatePath('/hrd/piece-rates');
                return {
                    id: row.id,
                    machineType: row.machineType,
                    ratePerKg: Number(row.ratePerKg),
                    status: row.status,
                    tierThresholdKg: toNullableNumber(row.tierThresholdKg),
                    upperRatePerKg: toNullableNumber(row.upperRatePerKg),
                };
            } catch (error) {
                if (error instanceof BusinessRuleError) throw error;
                logger.error('Failed to upsert process piece rate', {
                    error,
                    module: 'PieceRateActions',
                });
                throw new BusinessRuleError('Gagal menyimpan tarif borongan');
            }
        });
    },
);
