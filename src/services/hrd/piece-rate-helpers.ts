import { MachineType, Prisma, type PrismaClient } from '@prisma/client';

export type PieceSnapshot = {
    pieceRateSnapshot: Prisma.Decimal | null;
    pieceEarnings: Prisma.Decimal | null;
    pieceMachineType: MachineType | null;
};

export function calcPieceEarnings(
    quantityKg: number,
    ratePerKg: number,
): number {
    if (quantityKg <= 0 || ratePerKg <= 0) return 0;
    return Math.round(quantityKg * ratePerKg * 100) / 100;
}

async function resolveActivePieceRate(
    db: PrismaClient | Prisma.TransactionClient,
    machineType: MachineType,
): Promise<number | null> {
    const row = await db.processPieceRate.findUnique({
        where: { machineType },
        select: { ratePerKg: true, status: true },
    });
    if (!row || row.status !== 'ACTIVE') return null;
    const rate = Number(row.ratePerKg);
    return rate > 0 ? rate : null;
}

/**
 * Soft snapshot for PIECE operator.
 * Missing rate / machine / operator → null fields (do not block production).
 */
export async function buildPieceSnapshotForOperator(
    db: PrismaClient | Prisma.TransactionClient,
    input: {
        operatorId?: string | null;
        machineId?: string | null;
        quantityProduced: number;
    },
): Promise<PieceSnapshot> {
    const empty: PieceSnapshot = {
        pieceRateSnapshot: null,
        pieceEarnings: null,
        pieceMachineType: null,
    };

    if (!input.operatorId || !input.machineId || input.quantityProduced <= 0) {
        return empty;
    }

    const operator = await db.employee.findUnique({
        where: { id: input.operatorId },
        select: { payType: true },
    });
    if (!operator || operator.payType !== 'PIECE') return empty;

    const machine = await db.machine.findUnique({
        where: { id: input.machineId },
        select: { type: true },
    });
    if (!machine) return empty;

    const rate = await resolveActivePieceRate(db, machine.type);
    if (rate == null) {
        return {
            pieceRateSnapshot: null,
            pieceEarnings: null,
            pieceMachineType: machine.type,
        };
    }

    return {
        pieceRateSnapshot: new Prisma.Decimal(rate),
        pieceEarnings: new Prisma.Decimal(
            calcPieceEarnings(input.quantityProduced, rate),
        ),
        pieceMachineType: machine.type,
    };
}

export const VOID_PIECE_SNAPSHOT: PieceSnapshot = {
    pieceRateSnapshot: null,
    pieceEarnings: null,
    pieceMachineType: null,
};

export type PieceRateConfig = {
    ratePerKg: number;
    tierThresholdKg: number | null;
    upperRatePerKg: number | null;
};

export type PieceLineKg = { id: string; quantityKg: number };

export type PieceLineEarnings = {
    ratePerKg: number | null;
    earnings: number | null;
};

function roundRupiah(value: number): number {
    return Math.round(value * 100) / 100;
}

/** A tier applies only when both the threshold and the upper rate are set and > 0. */
export function isTieredPieceRate(config: PieceRateConfig): boolean {
    return (
        (config.tierThresholdKg ?? 0) > 0 && (config.upperRatePerKg ?? 0) > 0
    );
}

/**
 * Earnings for one operator-day on one machine type. Kg up to the threshold
 * pays the lower rate (exactly at the threshold included); kg above it pays
 * the upper rate. Without a complete tier the flat rate applies.
 */
export function calcTieredDayEarnings(
    totalKg: number,
    config: PieceRateConfig,
): number {
    if (totalKg <= 0) return 0;
    if (!isTieredPieceRate(config)) {
        return roundRupiah(totalKg * config.ratePerKg);
    }
    const threshold = config.tierThresholdKg ?? 0;
    const lowerKg = Math.min(totalKg, threshold);
    const upperKg = Math.max(totalKg - threshold, 0);
    return roundRupiah(
        lowerKg * config.ratePerKg + upperKg * (config.upperRatePerKg ?? 0),
    );
}

/**
 * Split a day's total earnings across rows by kg, in whole cents. Each row gets
 * its rounded share; the leftover cents (either sign) go to the heaviest row,
 * ties to the smaller id, so the shares sum to the total exactly. Rows without
 * kg get 0, and a day without kg allocates 0 everywhere.
 */
export function allocateGroupEarnings(
    lines: readonly PieceLineKg[],
    totalEarnings: number,
): Map<string, number> {
    const weighted = lines.filter((line) => line.quantityKg > 0);
    const totalKg = weighted.reduce((sum, line) => sum + line.quantityKg, 0);
    const totalCents = Math.round(totalEarnings * 100);
    const shares = weighted.map((line) => ({
        id: line.id,
        kg: line.quantityKg,
        cents: Math.round((totalCents * line.quantityKg) / totalKg),
    }));
    const leftover =
        totalCents - shares.reduce((sum, share) => sum + share.cents, 0);
    const heaviest = [...shares].sort(
        (a, b) => b.kg - a.kg || a.id.localeCompare(b.id),
    )[0];
    const centsById = new Map(
        shares.map((share): [string, number] => [
            share.id,
            share.cents + (share.id === heaviest?.id ? leftover : 0),
        ]),
    );
    return new Map(
        lines.map((line): [string, number] => [
            line.id,
            (centsById.get(line.id) ?? 0) / 100,
        ]),
    );
}

/**
 * Earnings for the rows of one machine type inside one operator-day that the
 * recompute may rewrite. `dayKg` counts frozen rows too; `frozenEarnings` is
 * what sealed rows already carry, subtracted from the tiered total (floor 0).
 * Flat: each row is calcPieceEarnings(kg, rate), so flat machines keep today's
 * values. Tier: the tiered day total is allocated by kg. No active rate: null.
 */
export function planGroupEarnings(input: {
    rows: readonly PieceLineKg[];
    dayKg: number;
    frozenEarnings: number;
    config: PieceRateConfig | null;
}): Map<string, PieceLineEarnings> {
    const { config, dayKg, frozenEarnings } = input;
    const weighted = input.rows.filter((row) => row.quantityKg > 0);
    if (!config) {
        return new Map(
            weighted.map((row): [string, PieceLineEarnings] => [
                row.id,
                { ratePerKg: null, earnings: null },
            ]),
        );
    }
    if (!isTieredPieceRate(config)) {
        return new Map(
            weighted.map((row): [string, PieceLineEarnings] => [
                row.id,
                {
                    ratePerKg: config.ratePerKg,
                    earnings: calcPieceEarnings(
                        row.quantityKg,
                        config.ratePerKg,
                    ),
                },
            ]),
        );
    }
    const remainder = Math.max(
        roundRupiah(calcTieredDayEarnings(dayKg, config) - frozenEarnings),
        0,
    );
    const allocated = allocateGroupEarnings(weighted, remainder);
    return new Map(
        weighted.map((row): [string, PieceLineEarnings] => {
            const earnings = allocated.get(row.id) ?? 0;
            return [
                row.id,
                { ratePerKg: roundRupiah(earnings / row.quantityKg), earnings },
            ];
        }),
    );
}
