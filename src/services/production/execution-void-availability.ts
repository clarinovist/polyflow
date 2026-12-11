import { MovementType, Prisma } from '@prisma/client';
import { ProductionRuleViolationError } from '@/lib/errors/errors';

/** How many downstream consumers to name in the rejection message. */
const MAX_CONSUMERS_LISTED = 3;
const CONSUMER_LOOKUP_LIMIT = 20;

type OutputMove = {
  id: string;
  productVariantId: string;
  toLocationId: string | null;
  quantity: Prisma.Decimal;
  createdAt: Date;
};

type Consumer = {
  quantity: Prisma.Decimal;
  reference: string | null;
  productionOrder: { orderNumber: string } | null;
  salesOrder: { orderNumber: string } | null;
};

const qtyFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 });

function formatQty(value: Prisma.Decimal.Value): string {
  return qtyFormatter.format(Number(value));
}

function consumerLabel(consumer: Consumer): string {
  if (consumer.productionOrder) return consumer.productionOrder.orderNumber;
  if (consumer.salesOrder) return consumer.salesOrder.orderNumber;
  return consumer.reference?.trim() || 'transaksi lain';
}

/** Sum consumed quantity per label, keeping first-consumption order. */
export function summarizeConsumers(consumers: Consumer[]): string[] {
  const totals = new Map<string, Prisma.Decimal>();
  for (const consumer of consumers) {
    const label = consumerLabel(consumer);
    const previous = totals.get(label) ?? new Prisma.Decimal(0);
    totals.set(label, previous.plus(consumer.quantity));
  }
  const entries = [...totals.entries()].map(([label, qty]) => `${label} (${formatQty(qty)})`);
  if (entries.length <= MAX_CONSUMERS_LISTED) return entries;
  const rest = entries.length - MAX_CONSUMERS_LISTED;
  return [...entries.slice(0, MAX_CONSUMERS_LISTED), `dan ${rest} transaksi lain`];
}

async function findConsumers(tx: Prisma.TransactionClient, move: OutputMove, locationId: string) {
  return tx.stockMovement.findMany({
    where: {
      productVariantId: move.productVariantId,
      fromLocationId: locationId,
      type: { in: [MovementType.OUT, MovementType.TRANSFER] },
      createdAt: { gte: move.createdAt },
      reversalOfId: null,
      NOT: { reference: { startsWith: 'VOID:' } },
    },
    orderBy: { createdAt: 'asc' },
    take: CONSUMER_LOOKUP_LIMIT,
    select: {
      quantity: true,
      reference: true,
      productionOrder: { select: { orderNumber: true } },
      salesOrder: { select: { orderNumber: true } },
    },
  });
}

async function buildShortageError(
  tx: Prisma.TransactionClient,
  move: OutputMove,
  locationId: string,
  available: Prisma.Decimal,
) {
  const [variant, location, consumers] = await Promise.all([
    tx.productVariant.findUnique({ where: { id: move.productVariantId }, select: { name: true } }),
    tx.location.findUnique({ where: { id: locationId }, select: { name: true } }),
    findConsumers(tx, move, locationId),
  ]);
  const productName = variant?.name ?? 'produk hasil';
  const locationName = location?.name ?? 'lokasi tujuan';
  const usedBy = summarizeConsumers(consumers);
  const usage = usedBy.length > 0
    ? `sudah dipakai oleh ${usedBy.join(', ')}`
    : 'sudah keluar dari lokasi tersebut';

  return new ProductionRuleViolationError(
    `Tidak bisa membatalkan hasil produksi ini. ${formatQty(move.quantity)} ${productName} dari eksekusi ini ${usage}. ` +
      `Sisa di ${locationName} tinggal ${formatQty(available)}. ` +
      'Batalkan atau koreksi pemakaian tersebut terlebih dahulu, atau hubungi admin untuk koreksi stok.',
    {
      reason: 'VOID_OUTPUT_ALREADY_CONSUMED',
      movementId: move.id,
      locationId,
      productVariantId: move.productVariantId,
      required: move.quantity.toString(),
      available: available.toString(),
      consumers: usedBy,
    },
  );
}

/**
 * Before a void takes a production output back out of stock, make sure the
 * output is still physically there. Locks the inventory row so a concurrent
 * consumer cannot slip in between this check and the deduction.
 */
export async function assertVoidOutputAvailable(
  tx: Prisma.TransactionClient,
  move: OutputMove,
): Promise<void> {
  const locationId = move.toLocationId;
  if (!locationId) return;

  const rows = await tx.$queryRaw<Array<{ quantity: string }>>`
    SELECT "quantity"::text AS quantity
    FROM "Inventory"
    WHERE "locationId" = ${locationId} AND "productVariantId" = ${move.productVariantId}
    FOR UPDATE
  `;
  const available = new Prisma.Decimal(rows[0]?.quantity ?? 0);
  if (available.gte(move.quantity)) return;

  throw await buildShortageError(tx, move, locationId, available);
}
