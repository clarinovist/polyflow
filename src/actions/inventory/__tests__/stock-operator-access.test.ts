import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/core/prisma';
import { requireAuth } from '@/lib/tools/auth-checks';
import { InventoryMovementService } from '@/services/inventory/movement-service';
import { InventoryCoreService } from '@/services/inventory/core-service';
import {
    adjustStock,
    adjustStockBulk,
    transferStockBulk,
    updateThreshold,
} from '../inventory';
import {
    addItemToOpname,
    deleteOpnameSession,
    getOpnameSession,
    getOpnameSessions,
    saveOpnameCount,
} from '../opname';
import { createLocation, updateLocation } from '../locations';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({
    requireAuth: vi.fn(),
    requireRole: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/services/inventory/movement-service', () => ({
    InventoryMovementService: {
        adjustStock: vi.fn(),
        adjustStockBulk: vi.fn(),
        transferStockBulk: vi.fn(),
    },
}));
vi.mock('@/services/inventory/core-service', () => ({
    InventoryCoreService: { updateThreshold: vi.fn() },
}));
vi.mock('@/services/inventory/query-service', () => ({
    InventoryQueryService: {},
}));
vi.mock('@/services/inventory/analytics-service', () => ({}));
vi.mock('@/services/inventory/stock-ledger-service', () => ({
    getStockLedger: vi.fn(),
}));
vi.mock('@/services/inventory/stock-opname-service', () => ({
    StockOpnameService: {},
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        stockOpname: {
            findMany: vi.fn(),
            findUnique: vi.fn(),
            delete: vi.fn(),
        },
        stockOpnameItem: {
            findUnique: vi.fn(),
            create: vi.fn(),
            count: vi.fn(),
        },
        productVariant: { findUnique: vi.fn() },
        location: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
        $transaction: vi.fn(),
    },
}));

const location = {
    name: 'Gudang Uji',
    slug: undefined,
    description: undefined,
    locationType: 'INTERNAL' as const,
    locationPurpose: 'GENERAL_PURPOSE' as const,
};

// Payload stok sengaja tidak valid: peran yang lolos berhenti di validasi.
const writes: Array<[string, () => Promise<unknown>]> = [
    ['adjustStock', () => adjustStock({} as never)],
    ['adjustStockBulk', () => adjustStockBulk({} as never)],
    ['transferStockBulk', () => transferStockBulk({} as never)],
    ['updateThreshold', () => updateThreshold('pv-1', 5)],
    ['saveOpnameCount', () => saveOpnameCount('op-1', [])],
    ['addItemToOpname', () => addItemToOpname('op-1', 'pv-1')],
    ['deleteOpnameSession', () => deleteOpnameSession('op-1')],
    ['createLocation', () => createLocation(location)],
    ['updateLocation', () => updateLocation('loc-1', location)],
];

const reads: Array<[string, () => Promise<unknown>]> = [
    ['getOpnameSessions', () => getOpnameSessions()],
    ['getOpnameSession', () => getOpnameSession('op-1')],
];

const USER_WITH_SECRET = {
    id: 'u-9',
    name: 'Operator Uji',
    email: 'uji@example.test',
    password: 'hash-rahasia',
};

/** Tiru Prisma: relasi `true` mengembalikan seluruh kolom, `select` hanya yang diminta. */
function projectUser(spec: unknown) {
    if (spec === true) return USER_WITH_SECRET;
    const { select } = spec as { select: Record<string, boolean> };
    return Object.fromEntries(
        Object.entries(USER_WITH_SECRET).filter(([key]) => select[key]),
    );
}

function loginAs(role: string) {
    vi.mocked(requireAuth).mockResolvedValue({
        user: { id: 'u-1', role, roles: [role] },
    } as never);
}

function logout() {
    vi.mocked(requireAuth).mockRejectedValue(
        Object.assign(new Error('NEXT_REDIRECT'), {
            digest: 'NEXT_REDIRECT;replace;/login;307;',
        }),
    );
}

function expectNoDataAccess() {
    for (const value of Object.values(prisma)) {
        const methods =
            typeof value === 'function' ? [value] : Object.values(value);
        for (const method of methods) expect(method).not.toHaveBeenCalled();
    }
    expect(InventoryMovementService.adjustStock).not.toHaveBeenCalled();
    expect(InventoryMovementService.adjustStockBulk).not.toHaveBeenCalled();
    expect(InventoryMovementService.transferStockBulk).not.toHaveBeenCalled();
    expect(InventoryCoreService.updateThreshold).not.toHaveBeenCalled();
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.stockOpname.findUnique).mockResolvedValue({
        status: 'OPEN',
    } as never);
    vi.mocked(prisma.stockOpnameItem.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.productVariant.findUnique).mockResolvedValue({
        id: 'pv-1',
        name: 'Produk Uji',
    } as never);
    vi.mocked(prisma.location.findUnique).mockResolvedValue(null);
});

describe('aksi stok, opname, dan lokasi', () => {
    it.each([...writes, ...reads])(
        '%s tanpa login dialihkan, data tidak disentuh',
        async (_n, run) => {
            logout();

            await expect(run()).rejects.toThrow('NEXT_REDIRECT');

            expectNoDataAccess();
        },
    );

    it.each(writes)('%s menolak peran non-operator stok', async (_n, run) => {
        for (const role of ['HRD', 'FINANCE', 'SALES']) {
            loginAs(role);

            expect(await run()).toMatchObject({
                success: false,
                code: 'AUTHORIZATION_ERROR',
            });
        }
        expectNoDataAccess();
    });

    it.each(writes)(
        '%s meloloskan Gudang, Produksi, PPIC, Admin',
        async (_n, run) => {
            for (const role of [
                'WAREHOUSE',
                'PRODUCTION',
                'PLANNING',
                'ADMIN',
            ]) {
                loginAs(role);

                const result = (await run()) as { code?: string };

                expect(result.code).not.toBe('AUTHORIZATION_ERROR');
            }
        },
    );
});

describe('opname — hash password pembuat tidak keluar', () => {
    beforeEach(() => loginAs('SALES'));

    it('getOpnameSessions hanya mengirim id dan nama pembuat', async () => {
        vi.mocked(prisma.stockOpname.findMany).mockImplementation((async (args: {
            include: { createdBy: unknown };
        }) => [{ createdBy: projectUser(args.include.createdBy) }]) as never);

        const result = await getOpnameSessions();

        expect(result).toMatchObject({
            success: true,
            data: [{ createdBy: { id: 'u-9', name: 'Operator Uji' } }],
        });
        expect(JSON.stringify(result)).not.toContain('hash-rahasia');
    });

    it('getOpnameSession hanya mengirim id dan nama pembuat', async () => {
        vi.mocked(prisma.stockOpname.findUnique).mockImplementation((async (args: {
            include: { createdBy: unknown };
        }) => ({
            createdBy: projectUser(args.include.createdBy),
        })) as never);

        const result = await getOpnameSession('op-1');

        expect(result).toMatchObject({
            success: true,
            data: { createdBy: { id: 'u-9', name: 'Operator Uji' } },
        });
        expect(JSON.stringify(result)).not.toContain('hash-rahasia');
    });
});
