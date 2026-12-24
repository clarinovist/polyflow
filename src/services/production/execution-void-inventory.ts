import { Prisma } from '@prisma/client';
import { InventoryCoreService } from '@/services/inventory/core-service';

/**
 * Mutasi tanpa productionExecutionId dikaitkan ke eksekusi lewat jendela waktu.
 * Mutasi manual di SPK yang sama bisa jatuh di jendela itu, tetapi bukan milik
 * eksekusi dan punya pembatalannya sendiri. Daftar ini sengaja berupa
 * pengecualian: acuan lama yang tidak dikenal tetap ikut dibalik.
 */
const MANUAL_MOVEMENT_PREFIXES = [
    'PROD-ISSUE-',
    'PROD-CONSOL-',
    'PROD-ADHOC-',
    'PROD-ADDITIONAL-',
    'VOID Issue:',
    'MAINT-',
] as const;
const MANUAL_SCRAP_MARKER = '[SCRAP:';

/** Catatan yang lebih tua dari ini dibanding pemakaiannya berasal dari staging. */
const CONSUMPTION_RECORD_TOLERANCE_MS = 10_000;

type VoidMove = {
    productVariantId: string;
    quantity: Prisma.Decimal;
    cost: Prisma.Decimal | null;
};

export function isExecutionWindowMovement(move: {
    productionExecutionId: string | null;
    reference: string | null;
}): boolean {
    if (move.productionExecutionId || !move.reference) return true;
    const { reference } = move;
    return (
        !MANUAL_MOVEMENT_PREFIXES.some((prefix) => reference.startsWith(prefix)) &&
        !reference.includes(MANUAL_SCRAP_MARKER)
    );
}

/**
 * Keluarkan hasil yang dibatalkan beserta nilainya. Pemanggil sudah mengunci
 * baris stok dan memastikan jumlahnya cukup. Bila nilai sisa tidak bisa
 * dihitung wajar, harga rata-rata dibiarkan apa adanya.
 */
export async function removeVoidedOutput(
    tx: Prisma.TransactionClient,
    move: VoidMove & { toLocationId: string | null },
): Promise<void> {
    const locationId = move.toLocationId!;
    const stock = await tx.inventory.findUniqueOrThrow({
        where: {
            locationId_productVariantId: { locationId, productVariantId: move.productVariantId },
        },
    });
    const remainingQty = stock.quantity.minus(move.quantity);
    const remainingValue =
        stock.averageCost && move.cost
            ? stock.quantity.mul(stock.averageCost).minus(move.quantity.mul(move.cost))
            : null;
    if (!remainingValue || remainingValue.lt(0) || remainingQty.lte(0)) {
        await InventoryCoreService.deductStock(
            tx, locationId, move.productVariantId, Number(move.quantity),
        );
        return;
    }
    await tx.inventory.update({
        where: { id: stock.id },
        data: {
            quantity: remainingQty,
            averageCost: remainingValue.div(remainingQty).toDecimalPlaces(4),
        },
    });
}

/** Kembalikan bahan dengan harga saat dipakai, bukan harga rata-rata sekarang. */
export async function returnVoidedMaterial(
    tx: Prisma.TransactionClient,
    move: VoidMove & { fromLocationId: string | null },
): Promise<void> {
    const locationId = move.fromLocationId!;
    const { productVariantId, cost } = move;
    const quantity = Number(move.quantity);
    const stock = cost?.isZero()
        ? await tx.inventory.findUnique({
              where: { locationId_productVariantId: { locationId, productVariantId } },
              select: { averageCost: true },
          })
        : null;
    // Harga rata-rata yang tidak diketahui (NULL) tidak boleh berubah menjadi nol.
    const isCostUnknown = !cost || (cost.isZero() && !stock?.averageCost);
    if (isCostUnknown) {
        await InventoryCoreService.incrementStock(tx, locationId, productVariantId, quantity);
        return;
    }
    await InventoryCoreService.incrementStockWithCost(
        tx, locationId, productVariantId, quantity, Number(cost),
    );
}

type ReturnedMaterial = {
    productVariantId: string;
    quantity: Prisma.Decimal;
    createdAt: Date;
};

function groupReturnedMaterials(returned: ReturnedMaterial[]) {
    const groups = new Map<string, { quantity: Prisma.Decimal; consumedAt: Date }>();
    for (const move of returned) {
        const previous = groups.get(move.productVariantId);
        groups.set(move.productVariantId, {
            quantity: move.quantity.plus(previous?.quantity ?? 0),
            consumedAt:
                previous && previous.consumedAt < move.createdAt ? previous.consumedAt : move.createdAt,
        });
    }
    return groups;
}

/**
 * Pulihkan catatan bahan tepat sebanyak yang dikembalikan ke stok. Pemakaian
 * mengubah baris STAGED menjadi ISSUED tanpa memperbarui issuedAt, jadi baris
 * dicari dari yang terbaru sampai jumlahnya terpenuhi, bukan dari jendela waktu.
 */
export async function restoreVoidedMaterialIssues(
    tx: Prisma.TransactionClient,
    params: {
        productionOrderId: string;
        issuedAt: Prisma.DateTimeFilter;
        returned: ReturnedMaterial[];
        /** Catatan yang dibekukan periode biaya tidak boleh berubah. */
        frozenIssueIds?: string[];
    },
): Promise<void> {
    const groups = groupReturnedMaterials(params.returned);
    if (groups.size === 0) return;

    const issues = await tx.materialIssue.findMany({
        where: {
            productionOrderId: params.productionOrderId,
            productVariantId: { in: [...groups.keys()] },
            status: 'ISSUED',
            productionExecutionId: null,
            additionalMaterialRequest: { is: null },
            ...(params.frozenIssueIds?.length ? { id: { notIn: params.frozenIssueIds } } : {}),
            issuedAt: params.issuedAt,
        },
        orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }],
    });

    for (const [productVariantId, group] of groups) {
        let remaining = group.quantity;
        for (const issue of issues.filter((row) => row.productVariantId === productVariantId)) {
            if (remaining.lte(0)) break;
            const isFromStaging =
                issue.stagedSourceId !== null ||
                group.consumedAt.getTime() - issue.issuedAt.getTime() > CONSUMPTION_RECORD_TOLERANCE_MS;
            const status = isFromStaging ? 'STAGED' : 'VOIDED';
            if (issue.quantity.lte(remaining)) {
                await tx.materialIssue.update({ where: { id: issue.id }, data: { status } });
                remaining = remaining.minus(issue.quantity);
                continue;
            }
            await tx.materialIssue.update({
                where: { id: issue.id },
                data: { quantity: issue.quantity.minus(remaining) },
            });
            await tx.materialIssue.create({
                data: {
                    productionOrderId: issue.productionOrderId,
                    productVariantId,
                    quantity: remaining,
                    status,
                    issuedAt: issue.issuedAt,
                    createdById: issue.createdById,
                    batchId: issue.batchId,
                    locationId: issue.locationId,
                    stagedSourceId: issue.stagedSourceId,
                },
            });
            remaining = new Prisma.Decimal(0);
        }
    }
}
