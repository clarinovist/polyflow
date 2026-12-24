import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { createDeliveryOrderFromSalesOrder } from '../delivery-fulfillment-service';

const store = vi.hoisted(() => ({ numbers: [] as string[] }));

vi.mock('@/lib/core/prisma', () => {
    // Tiru tabel DeliveryOrder: nomor tersimpan sesuai urutan dibuat.
    const matching = (where?: { orderNumber?: { startsWith: string } }) =>
        store.numbers
            .filter((n) => n.startsWith(where?.orderNumber?.startsWith ?? ''))
            .map((orderNumber) => ({ orderNumber }));
    const db = {
        $queryRaw: vi.fn(),
        $transaction: vi.fn(),
        salesOrder: { findUnique: vi.fn() },
        fiscalPeriod: {
            findUnique: vi.fn().mockResolvedValue({ status: 'OPEN' }),
        },
        deliveryOrder: {
            findFirst: vi.fn(async () => {
                const last = store.numbers.at(-1);
                return last ? { orderNumber: last } : null;
            }),
            findMany: vi.fn(
                async (args: {
                    where?: {
                        salesOrderId?: string;
                        orderNumber?: { startsWith: string };
                    };
                }) => (args.where?.salesOrderId ? [] : matching(args.where)),
            ),
            create: vi.fn(async ({ data }: { data: object }) => ({
                id: 'do-new',
                ...data,
            })),
        },
    };
    db.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
        run(db),
    );
    return { prisma: db, getTenantDbFromContext: () => db };
});
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));

const salesOrder = {
    id: 'so-1',
    orderNumber: 'SO-2026-0001',
    status: 'CONFIRMED',
    items: [
        {
            id: 'soi-1',
            productVariantId: 'pv-1',
            quantity: { toNumber: () => 10 },
            deliveredQty: { toNumber: () => 0 },
            enteredUnit: 'KG',
            conversionFactorSnapshot: null,
            productVariant: { product: { productType: 'FINISHED_GOOD' } },
        },
    ],
};

async function createOn(date: string) {
    const created = await createDeliveryOrderFromSalesOrder({
        salesOrderId: 'so-1',
        sourceLocationId: 'loc-1',
        userId: 'user-1',
        deliveryDate: new Date(date),
    });
    return created.orderNumber;
}

const range = (year: number, last: number) =>
    Array.from(
        { length: last },
        (_, i) => `DO-${year}-${String(i + 1).padStart(4, '0')}`,
    );

beforeEach(() => {
    vi.clearAllMocks();
    store.numbers = [];
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        salesOrder as never,
    );
});

describe('nomor Surat Jalan', () => {
    it('tidak terpengaruh SJ tahun lain yang dibuat belakangan', async () => {
        store.numbers = [...range(2026, 409), 'DO-2027-0001'];

        expect(await createOn('2026-09-15T03:00:00.000Z')).toBe('DO-2026-0410');
    });

    it('tahun baru mulai dari 0001', async () => {
        store.numbers = range(2025, 12);

        expect(await createOn('2026-09-15T03:00:00.000Z')).toBe('DO-2026-0001');
    });

    it('mengambil angka terbesar, bukan urutan teks, setelah lewat 9999', async () => {
        store.numbers = ['DO-2026-10000', 'DO-2026-9999', 'DO-2026-0002'];

        expect(await createOn('2026-09-15T03:00:00.000Z')).toBe(
            'DO-2026-10001',
        );
    });

    it('mengabaikan akhiran yang bukan angka', async () => {
        store.numbers = ['DO-2026-0007', 'DO-2026-REVISI'];

        expect(await createOn('2026-09-15T03:00:00.000Z')).toBe('DO-2026-0008');
    });

    it('mengunci penomoran sebelum membaca nomor terakhir', async () => {
        await createOn('2026-09-15T03:00:00.000Z');

        const queryRaw = vi.mocked(prisma.$queryRaw);
        const lockIndex = queryRaw.mock.calls.findIndex((call) =>
            String((call[0] as unknown as string[]).join('')).includes(
                "pg_advisory_xact_lock(hashtext('delivery-order-number'))",
            ),
        );
        expect(lockIndex).toBeGreaterThanOrEqual(0);
        const numberRead = vi
            .mocked(prisma.deliveryOrder.findMany)
            .mock.calls.findIndex(([args]) =>
                Boolean(
                    (args as { where?: { orderNumber?: unknown } }).where
                        ?.orderNumber,
                ),
            );
        expect(queryRaw.mock.invocationCallOrder[lockIndex]).toBeLessThan(
            vi.mocked(prisma.deliveryOrder.findMany).mock.invocationCallOrder[
                numberRead
            ],
        );
    });
});
