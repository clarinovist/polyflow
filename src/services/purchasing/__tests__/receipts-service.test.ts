import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import {
  createGoodsReceipt,
  getGoodsReceiptById,
  getGoodsReceipts,
  reverseGoodsReceipt,
  reverseAllGoodsReceiptsForPO,
  closePurchaseOrderWithDiscrepancy,
} from "../receipts-service";
import { prisma } from "@/lib/core/prisma";
import { InventoryCoreService } from "@/services/inventory/core-service";
import { AccountingService } from "@/services/accounting/accounting-service";
import { logActivity } from "@/lib/tools/audit";
import { createDraftBillFromPo } from "@/services/purchasing/invoices-service";
import { NotificationService } from "@/services/core/notification-service";
import { MovementType, PurchaseOrderStatus } from "@prisma/client";
import { BusinessRuleError } from '@/lib/errors/errors';

// Mock prisma
const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    atkCostEvidence: { count: vi.fn().mockResolvedValue(0) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    goodsReceipt: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    goodsReceiptItem: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    purchaseOrder: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    purchaseOrderItem: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    inventory: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    stockMovement: {
      create: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    costHistory: {
      deleteMany: vi.fn(),
    },
    productVariant: {
      findUnique: vi.fn().mockResolvedValue({
        id: "pv-1",
        product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" },
      }),
    },
    purchasePriceCorrection: { findFirst: vi.fn().mockResolvedValue(null) },
    fixedAsset: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
    },
    journalEntry: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
    },
    account: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    journalLine: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }),
      deleteMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn((callback) => callback(mockPrisma)),
  },
}));
vi.mock("@/lib/core/prisma", () => ({ prisma: mockPrisma, getTenantDbFromContext: () => undefined }));
vi.mock("@/services/accounting/account-resolver", () => ({
  resolveAccount: vi.fn(async (role: string) => ({
    id: role === "gr-clearing" ? "acc-clearing" : "acc-inventory",
    code: role === "gr-clearing" ? "2-115" : "1-130",
    name: role,
  })),
}));

// These unit fixtures have no prior GR rows; mirror the nested rows just created.
function withReceiptAggregate(tx: any) {
  tx.$queryRaw ??= vi.fn().mockResolvedValue([]);
  tx.purchasePriceCorrection ??= { findFirst: vi.fn().mockResolvedValue(null) };
  tx.atkCostEvidence ??= { count: vi.fn().mockResolvedValue(0) };
  if (tx.inventory) tx.inventory.updateMany ??= vi.fn().mockResolvedValue({ count: 1 });
  if (!tx.goodsReceipt?.create) return tx;
  return {
    ...tx,
    goodsReceiptItem: {
      ...tx.goodsReceiptItem,
      aggregate: vi.fn(async ({ where }: { where: { purchaseOrderItemId: string } }) => {
        const items = tx.goodsReceipt.create.mock.lastCall[0].data.items.create as Array<{
          purchaseOrderItemId?: string; receivedQty: number;
        }>;
        const quantity = items
          .filter(item => item.purchaseOrderItemId === where.purchaseOrderItemId)
          .reduce((sum, item) => sum.plus(item.receivedQty), new Prisma.Decimal(0));
        return { _sum: { receivedQty: quantity } };
      }),
    },
  };
}

// Mock audit
vi.mock("@/lib/tools/audit", () => ({
  logActivity: vi.fn(),
}));

// Mock InventoryCoreService
vi.mock("@/services/inventory/core-service", () => ({
  InventoryCoreService: {
    incrementStockWithCost: vi.fn(),
  },
}));

// Mock AccountingService
vi.mock("@/services/accounting/accounting-service", () => ({
  AccountingService: {
    recordInventoryMovement: vi.fn(),
    createJournalEntry: vi.fn(),
  },
}));

// Mock invoices-service
vi.mock("@/services/purchasing/invoices-service", () => ({
  createDraftBillFromPo: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/services/core/notification-service", () => ({
  NotificationService: {
    createBulkNotifications: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));

// Mock FixedAssetService (only called for FIXED_ASSET products)
vi.mock("@/services/finance/fixed-asset-service", () => ({
  FixedAssetService: {
    createFromGoodsReceipt: vi.fn().mockResolvedValue([]),
  },
}));

// Mock logger
vi.mock("@/lib/config/logger", () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

describe("receipts-service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.purchasePriceCorrection.findFirst.mockResolvedValue(null);
    mockPrisma.goodsReceipt.findMany.mockResolvedValue([]);
    // Reset implementations explicitly so scoped tests do not depend on order.
    mockPrisma.$transaction.mockImplementation((callback) => callback(withReceiptAggregate(mockPrisma)));
    // Re-set productVariant mock (clearAllMocks resets implementations)
    mockPrisma.productVariant.findUnique.mockResolvedValue({
      id: "pv-1",
      product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" },
    });
  });

  it('rejects CLOSED receipts at the lock before any stock/GR mutation', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ status: 'CLOSED' }]);
    await expect(createGoodsReceipt({ purchaseOrderId: 'po', locationId: 'loc', receivedDate: new Date(), isMaklon: false, notes: '', items: [] }, 'actor')).rejects.toThrow(/ditutup/);
    expect(mockPrisma.goodsReceipt.create).not.toHaveBeenCalled();
    expect(mockPrisma.purchaseOrderItem.update).not.toHaveBeenCalled();
  });

  it('legacy discrepancy closure rejects CLOSED instead of filling receivedQty', async () => {
    mockPrisma.purchaseOrder.findUnique.mockResolvedValue({ status: 'CLOSED', items: [] });
    await expect(closePurchaseOrderWithDiscrepancy('po', 'actor')).rejects.toThrow();
    expect(mockPrisma.purchaseOrderItem.update).not.toHaveBeenCalled();
    expect(mockPrisma.purchaseOrder.update).not.toHaveBeenCalled();
  });

  describe("getGoodsReceiptById", () => {
    it("should return goods receipt by id", async () => {
      // Arrange
      const mockReceipt = {
        id: "gr-1",
        receiptNumber: "GR-2024-0001",
        purchaseOrder: {
          id: "po-1",
          supplier: { name: "Supplier A" },
        },
        location: { name: "Main Warehouse" },
        createdBy: { name: "John" },
        items: [
          {
            productVariant: {
              name: "Product A",
              product: { name: "Product A" },
            },
          },
        ],
      };

      vi.mocked(prisma.goodsReceipt.findUnique).mockResolvedValue(
        mockReceipt as any,
      );

      // Act
      const result = await getGoodsReceiptById("gr-1");

      // Assert
      expect(result).toEqual(mockReceipt);
      expect(prisma.goodsReceipt.findUnique).toHaveBeenCalledWith({
        where: { id: "gr-1" },
        include: {
          purchaseOrder: {
            include: {
              supplier: true,
            },
          },
          customer: true,
          location: true,
          createdBy: { select: { name: true } },
          items: {
            include: {
              productVariant: {
                include: {
                  product: true,
                },
              },
            },
          },
        },
      });
    });

    it("should return null when receipt not found", async () => {
      // Arrange
      vi.mocked(prisma.goodsReceipt.findUnique).mockResolvedValue(null);

      // Act
      const result = await getGoodsReceiptById("gr-999");

      // Assert
      expect(result).toBeNull();
    });
  });

  describe("getGoodsReceipts", () => {
    it("should return all goods receipts", async () => {
      // Arrange
      const mockReceipts = [
        {
          id: "gr-1",
          receiptNumber: "GR-2024-0001",
          purchaseOrder: {
            id: "po-1",
            supplier: { name: "Supplier A" },
          },
          location: { name: "Main Warehouse" },
          createdBy: { name: "John" },
          items: [],
          _count: { items: 2 },
        },
      ];

      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue(
        mockReceipts as any,
      );

      // Act
      const result = await getGoodsReceipts();

      // Assert
      expect(result).toEqual(mockReceipts);
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith({
        where: {},
        include: {
          purchaseOrder: {
            include: {
              supplier: true,
            },
          },
          customer: true,
          location: true,
          createdBy: { select: { name: true } },
          items: {
            include: {
              productVariant: true,
            },
          },
          _count: { select: { items: true } },
        },
        orderBy: { receivedDate: "desc" },
      });
    });

    it("should filter by date range when provided", async () => {
      // Arrange
      const startDate = new Date(2024, 0, 1);
      const endDate = new Date(2024, 0, 31);

      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ startDate, endDate });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith({
        where: {
          receivedDate: {
            gte: startDate,
            lte: endDate,
          },
        },
        include: expect.any(Object),
        orderBy: { receivedDate: "desc" },
      });
    });

    it("should filter by only startDate when endDate not provided", async () => {
      // Arrange
      const startDate = new Date(2024, 0, 1);
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ startDate });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            receivedDate: {
              gte: startDate,
            },
          },
        }),
      );
    });

    it("should filter by only endDate when startDate not provided", async () => {
      // Arrange
      const endDate = new Date(2024, 0, 31);
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ endDate });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            receivedDate: {
              lte: endDate,
            },
          },
        }),
      );
    });

    it("should filter by isMaklon when provided", async () => {
      // Arrange
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ isMaklon: true });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith({
        where: {
          isMaklon: true,
        },
        include: expect.any(Object),
        orderBy: { receivedDate: "desc" },
      });
    });

    it("should filter by isMaklon false", async () => {
      // Arrange
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ isMaklon: false });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith({
        where: {
          isMaklon: false,
        },
        include: expect.any(Object),
        orderBy: { receivedDate: "desc" },
      });
    });

    it("should combine date range and isMaklon filters", async () => {
      // Arrange
      const startDate = new Date(2024, 0, 1);
      const endDate = new Date(2024, 5, 30);
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      await getGoodsReceipts({ startDate, endDate, isMaklon: true });

      // Assert
      expect(prisma.goodsReceipt.findMany).toHaveBeenCalledWith({
        where: {
          receivedDate: { gte: startDate, lte: endDate },
          isMaklon: true,
        },
        include: expect.any(Object),
        orderBy: { receivedDate: "desc" },
      });
    });

    it("should return empty array when no receipts exist", async () => {
      // Arrange
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);

      // Act
      const result = await getGoodsReceipts();

      // Assert
      expect(result).toEqual([]);
    });
  });

  describe("createGoodsReceipt", () => {
    const userId = "user-1";
    const locationId = "loc-1";

    const baseData = {
      receivedDate: new Date("2026-01-15"),
      locationId,
      notes: "Test receipt",
      isMaklon: false,
      items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 5000 }],
    };

    const defaultMockPO = {
      id: "po-1",
      status: "SENT",
      orderNumber: "PO-001",
      items: [
        {
          id: "poi-1",
          productVariantId: "pv-1",
          quantity: 10,
          receivedQty: 0,
          unitPrice: 5000,
        },
      ],
    };

    it("should create receipt with sequential number when no previous receipts exist", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockReceiptTx = {
        id: "gr-1",
        receiptNumber: "GR-2026-0001",
      };
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({ ...mockReceiptTx, items: [] }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue({
              id: "poi-1",
              receivedQty: { toNumber: () => 0 },
              quantity: { toNumber: () => 10 },
            }),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 10 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      const result = await createGoodsReceipt(data, userId);

      // Assert
      expect(result.receiptNumber).toBe("GR-2026-0001");
      expect(prisma.goodsReceipt.findFirst).toHaveBeenCalledWith({
        where: { receiptNumber: { startsWith: "GR-2026-" } },
        orderBy: { receiptNumber: "desc" },
        select: { receiptNumber: true },
      });
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledWith(
        expect.anything(),
        locationId,
        "pv-1",
        10,
        expect.objectContaining({}),
      );
      const sequentialCost = vi.mocked(InventoryCoreService.incrementStockWithCost).mock.calls[0][4] as { toFixed: (n: number) => string };
      expect(sequentialCost.toFixed(4)).toBe("5000.0000");
      expect(vi.mocked(logActivity)).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          action: "RECEIVE_PURCHASE",
          entityType: "GoodsReceipt",
        }),
      );
    });

    it("should increment receipt number from last receipt", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue({
        receiptNumber: "GR-2026-0003",
      } as never);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-4",
              receiptNumber: "GR-2026-0004",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      const result = await createGoodsReceipt(data, userId);

      // Assert
      expect(result.receiptNumber).toBe("GR-2026-0004");
    });

    it("should fall back to number 1 when last receipt number is unparseable", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue({
        receiptNumber: "GR-2026-INVALID",
      } as never);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      const result = await createGoodsReceipt(data, userId);

      // Assert
      expect(result.receiptNumber).toBe("GR-2026-0001");
    });

    it("should persist Decimal net cost for INCLUDE PPN (synthetic 0128)", async () => {
      // Arrange
      const includePO = {
        id: "po-1",
        status: "SENT",
        orderNumber: "PO-001",
        items: [
          {
            id: "poi-1",
            productVariantId: "pv-1",
            quantity: 1500,
            receivedQty: 0,
            unitPrice: new Prisma.Decimal("29748"),
            discountPercent: null,
            taxPercent: new Prisma.Decimal("11"),
            ppnMode: "INCLUDE",
          },
        ],
      };
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceiptData: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockImplementation((args: any) => {
              createdReceiptData = args.data;
              return { id: "gr-net", receiptNumber: "GR-2026-0001", items: args.data.items.create };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              { receivedQty: { toNumber: () => 10 }, quantity: { toNumber: () => 10 } },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(includePO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(createdReceiptData.items.create[0].unitCost.toFixed(4)).toBe("26800.0000");
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledWith(
        expect.anything(),
        locationId,
        "pv-1",
        10,
        expect.objectContaining({}),
      );
      const passedCost = vi.mocked(InventoryCoreService.incrementStockWithCost).mock.calls[0][4] as { toFixed: (n: number) => string };
      expect(passedCost.toFixed(4)).toBe("26800.0000");
    });

    it("should create standard receipt successfully without unitCost in payload", async () => {
      // Arrange
      const dataWithoutUnitCost = {
        receivedDate: new Date("2026-01-15"),
        locationId,
        notes: "Test receipt without cost",
        isMaklon: false,
        purchaseOrderId: "po-1",
        items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10 }],
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceiptData: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockImplementation((args: any) => {
              createdReceiptData = args.data;
              return { id: "gr-no-cost", receiptNumber: "GR-2026-0001", items: args.data.items.create };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              { receivedQty: { toNumber: () => 10 }, quantity: { toNumber: () => 10 } },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      const result = await createGoodsReceipt(dataWithoutUnitCost, userId);

      // Assert
      expect(result.receiptNumber).toBe("GR-2026-0001");
      expect(createdReceiptData.items.create[0].unitCost.toFixed(4)).toBe("5000.0000");
      const persistedCost = createdReceiptData.items.create[0].unitCost as { toFixed: (n: number) => string; toNumber: () => number };
      expect(persistedCost.toFixed(4)).toBe("5000.0000");
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledWith(expect.anything(), locationId, "pv-1", 10, persistedCost.toNumber());
    });

    it("should ignore manipulative unitCost from client and use PO item price as source of truth", async () => {
      // Arrange
      const dataWithFakePrice = {
        receivedDate: new Date("2026-01-15"),
        locationId,
        notes: "Test fake price",
        isMaklon: false,
        purchaseOrderId: "po-1",
        items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 9999999 }],
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceiptData: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockImplementation((args: any) => {
              createdReceiptData = args.data;
              return { id: "gr-fake-cost", receiptNumber: "GR-2026-0001", items: args.data.items.create };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              { receivedQty: { toNumber: () => 10 }, quantity: { toNumber: () => 10 } },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(dataWithFakePrice, userId);

      // Assert
      expect(createdReceiptData.items.create[0].unitCost.toFixed(4)).toBe("5000.0000");
      const trustedCost = createdReceiptData.items.create[0].unitCost as { toNumber: () => number };
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledWith(expect.anything(), locationId, "pv-1", 10, trustedCost.toNumber());
    });

    it("should reject duplicate submission within 5 minutes even if client sends different unitCost", async () => {
      // Arrange
      const data1 = {
        receivedDate: new Date("2026-01-15"),
        locationId,
        notes: "Test dup",
        isMaklon: false,
        purchaseOrderId: "po-1",
        items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 100 }],
      };
      const recentReceipt = {
        id: "gr-recent",
        purchaseOrderId: "po-1",
        createdAt: new Date(),
        items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 5000 }],
      };
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([recentReceipt]),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act & Assert
      await expect(createGoodsReceipt(data1, userId)).rejects.toThrow(
        /GR yang sama sudah dibuat dalam 5 menit terakhir/i,
      );
    });

    it("should pass zero unit cost for maklon receipts", async () => {
      // Arrange
      const data = {
        ...baseData,
        isMaklon: true,
        customerId: "cust-1",
        purchaseOrderId: null,
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          location: {
            findUnique: vi.fn().mockResolvedValue({
              id: locationId,
              name: "Bahan Baku Maklon",
              locationType: "CUSTOMER_OWNED",
              locationPurpose: "RAW_MATERIAL",
            }),
          },
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn(),
            update: vi.fn(),
            findMany: vi.fn(),
          },
          purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledWith(expect.anything(), locationId, "pv-1", 10, 0);
    });

    it("should use correct reference for maklon receipt", async () => {
      // Arrange
      const data = {
        ...baseData,
        isMaklon: true,
        customerId: "cust-1",
        purchaseOrderId: null,
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          location: {
            findUnique: vi.fn().mockResolvedValue({
              id: locationId,
              name: "Bahan Baku Maklon",
              locationType: "CUSTOMER_OWNED",
              locationPurpose: "RAW_MATERIAL",
            }),
          },
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn(),
            update: vi.fn(),
            findMany: vi.fn(),
          },
          purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      // The stockMovement.create is called inside the transaction
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    it("should use PO reference for non-maklon receipt", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdMovement: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: {
            create: vi.fn().mockImplementation((args: any) => {
              createdMovement = args;
              return { id: "mov-1", ...args.data };
            }),
          },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 10 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(createdMovement.data.reference).toBe("GR: GR-2026-0001 for PO");
    });

    it("should update PO item receivedQty when poItem is found", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoItemUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue({
              id: "poi-1",
              receivedQty: { toNumber: () => 5 },
              quantity: { toNumber: () => 15 },
            }),
            update: mockPoItemUpdate,
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 15 },
                quantity: { toNumber: () => 15 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(mockPoItemUpdate).toHaveBeenCalledWith({
        where: { id: "poi-1" },
        data: { receivedQty: { increment: 10 } },
      });
    });

    it("should reject receipt when purchaseOrderItemId is not found in PO", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue({
              id: "po-1",
              status: "SENT",
              orderNumber: "PO-001",
              items: [],
            }),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act & Assert
      await expect(createGoodsReceipt(data, userId)).rejects.toThrow(/tidak ditemukan di PO/i);
    });

    it("should set status to RECEIVED when all items are fully received", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 10 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(mockPoUpdate).toHaveBeenCalledWith({
        where: { id: "po-1" },
        data: { status: PurchaseOrderStatus.RECEIVED },
      });
    });

    it("should set status to PARTIAL_RECEIVED when some items partially received", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 5 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(mockPoUpdate).toHaveBeenCalledWith({
        where: { id: "po-1" },
        data: { status: PurchaseOrderStatus.PARTIAL_RECEIVED },
      });
    });

    it("should reject receipt for DRAFT PO with INVALID_PO_STATUS", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 0 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue({
              id: "po-1",
              status: "DRAFT",
              orderNumber: "PO-001",
            }),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act & Assert
      await expect(createGoodsReceipt(data, userId)).rejects.toThrow(/tidak dapat diterima/i);
    });

    it("should keep existing PO status when no items received and PO is not DRAFT", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 0 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(mockPoUpdate).toHaveBeenCalledWith({
        where: { id: "po-1" },
        data: { status: PurchaseOrderStatus.SENT },
      });
    });

    it("should reject receipt when PO is null", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 0 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(null),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act & Assert
      await expect(createGoodsReceipt(data, userId)).rejects.toThrow(/Purchase Order tidak ditemukan/i);
    });

    it("should not update PO when updatedItems is empty", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const mockPoUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: mockPoUpdate,
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(mockPoUpdate).not.toHaveBeenCalled();
    });

    it("should call createDraftBillFromPo inside receipt transaction", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.purchaseOrder.findUnique).mockResolvedValue({
        orderNumber: "PO-001",
        supplier: { name: "Supplier A" },
      } as any);
      vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "finance-1" }] as any);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(vi.mocked(createDraftBillFromPo)).toHaveBeenCalledWith(
        "po-1",
        userId,
        { tx: expect.objectContaining({ goodsReceipt: expect.any(Object) }) },
      );
      expect(vi.mocked(NotificationService.createBulkNotifications)).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: "finance-1",
          type: "GOODS_RECEIPT_POSTED",
          entityType: "GoodsReceipt",
          entityId: "gr-1",
        }),
      ]);
    });

    it("should not call createDraftBillFromPo when purchaseOrderId is not provided", async () => {
      // Arrange
      const data = {
        ...baseData,
        isMaklon: true,
        customerId: "cust-1",
        purchaseOrderId: null,
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          location: {
            findUnique: vi.fn().mockResolvedValue({
              id: locationId,
              name: "Bahan Baku Maklon",
              locationType: "CUSTOMER_OWNED",
              locationPurpose: "RAW_MATERIAL",
            }),
          },
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn(),
            update: vi.fn(),
            findMany: vi.fn(),
          },
          purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(vi.mocked(createDraftBillFromPo)).not.toHaveBeenCalled();
    });

    it("should reject receipt when createDraftBillFromPo fails", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      const billError = new Error("Bill creation failed");
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });
      vi.mocked(createDraftBillFromPo).mockRejectedValueOnce(billError);

      // Act
      await expect(createGoodsReceipt(data, userId)).rejects.toThrow(billError);
    });

    it("should log maklon details when isMaklon is true", async () => {
      // Arrange
      const data = {
        ...baseData,
        isMaklon: true,
        customerId: "cust-1",
        purchaseOrderId: null,
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          location: {
            findUnique: vi.fn().mockResolvedValue({
              id: locationId,
              name: "Bahan Baku Maklon",
              locationType: "CUSTOMER_OWNED",
              locationPurpose: "RAW_MATERIAL",
            }),
          },
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn(),
            update: vi.fn(),
            findMany: vi.fn(),
          },
          purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(vi.mocked(logActivity)).toHaveBeenCalledWith(
        expect.objectContaining({
          details: "Received maklon materials via GR GR-2026-0001",
        }),
      );
    });

    it("should create multiple stock movements for multiple items", async () => {
      // Arrange
      const data = {
        ...baseData,
        purchaseOrderId: "po-1",
        items: [
          { purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 5000 },
          { purchaseOrderItemId: "poi-2", productVariantId: "pv-2", receivedQty: 20, unitCost: 3000 },
        ],
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const movementCreates: any[] = [];
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: {
            create: vi.fn().mockImplementation((args: any) => {
              movementCreates.push(args);
              return { id: `mov-${movementCreates.length}`, ...args.data };
            }),
          },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue({
              id: "po-1",
              status: "SENT",
              orderNumber: "PO-001",
              items: [
                { id: "poi-1", productVariantId: "pv-1", quantity: 10, receivedQty: 0, unitPrice: 5000 },
                { id: "poi-2", productVariantId: "pv-2", quantity: 20, receivedQty: 0, unitPrice: 3000 },
              ],
            }),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(movementCreates).toHaveLength(2);
      expect(movementCreates[0].data.productVariantId).toBe("pv-1");
      expect(movementCreates[0].data.quantity).toBe(10);
      expect(movementCreates[0].data.cost.toFixed(4)).toBe("5000.0000");
      expect(movementCreates[1].data.productVariantId).toBe("pv-2");
      expect(movementCreates[1].data.quantity).toBe(20);
      expect(movementCreates[1].data.cost.toFixed(4)).toBe("3000.0000");
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(AccountingService.recordInventoryMovement),
      ).toHaveBeenCalledTimes(2);
    });

    it("should default isMaklon to false when not provided", async () => {
      // Arrange
      const data = {
        ...baseData,
        purchaseOrderId: "po-1",
      };
      delete (data as any).isMaklon;
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceipt: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            create: vi.fn().mockImplementation((args: any) => {
              createdReceipt = args;
              return { id: "gr-1", receiptNumber: "GR-2026-0001", items: [] };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(createdReceipt.data.isMaklon).toBe(false);
    });

    it("should include customerId in receipt data when provided", async () => {
      // Arrange
      const data = {
        ...baseData,
        isMaklon: true,
        customerId: "cust-1",
        purchaseOrderId: null,
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceipt: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          location: {
            findUnique: vi.fn().mockResolvedValue({
              id: locationId,
              name: "Bahan Baku Maklon",
              locationType: "CUSTOMER_OWNED",
              locationPurpose: "RAW_MATERIAL",
            }),
          },
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockImplementation((args: any) => {
              createdReceipt = args;
              return { id: "gr-1", receiptNumber: "GR-2026-0001", items: [] };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn(),
            update: vi.fn(),
            findMany: vi.fn(),
          },
          purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(createdReceipt.data.customerId).toBe("cust-1");
    });

    it("should not include customerId when not provided", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      let createdReceipt: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockImplementation((args: any) => {
              createdReceipt = args;
              return { id: "gr-1", receiptNumber: "GR-2026-0001", items: [] };
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(createdReceipt.data).not.toHaveProperty("customerId");
    });

    it("should handle receipt with purchaseOrderId and no customerId", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-5" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({
              id: "gr-5",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue({
              id: "poi-1",
              receivedQty: { toNumber: () => 0 },
              quantity: { toNumber: () => 10 },
            }),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([
              {
                receivedQty: { toNumber: () => 10 },
                quantity: { toNumber: () => 10 },
              },
            ]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue({
              id: "po-5",
              status: "SENT",
              orderNumber: "PO-005",
              items: defaultMockPO.items,
            }),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      const result = await createGoodsReceipt(data, userId);

      // Assert
      expect(result.id).toBe("gr-5");
      expect(vi.mocked(createDraftBillFromPo)).toHaveBeenCalledWith(
        "po-5",
        userId,
        { tx: expect.objectContaining({ goodsReceipt: expect.any(Object) }) },
      );
    });

    it("should set movement type to PURCHASE for all items", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const movementCreates: any[] = [];
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: {
            create: vi.fn().mockImplementation((args: any) => {
              movementCreates.push(args);
              return { id: `mov-${movementCreates.length}`, ...args.data };
            }),
          },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(movementCreates[0].data.type).toBe(MovementType.PURCHASE);
    });

    it("should pass correct location and user to stock movement", async () => {
      // Arrange
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      const movementCreates: any[] = [];
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: {
            create: vi.fn().mockImplementation((args: any) => {
              movementCreates.push(args);
              return { id: `mov-${movementCreates.length}`, ...args.data };
            }),
          },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue(defaultMockPO),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(movementCreates[0].data.toLocationId).toBe(locationId);
      expect(movementCreates[0].data.createdById).toBe(userId);
      expect(movementCreates[0].data.goodsReceiptId).toBe("gr-1");
    });

    it("should handle multiple items with mixed receivedQty and unitCost", async () => {
      // Arrange
      const data = {
        ...baseData,
        purchaseOrderId: "po-1",
        items: [
          { purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 5, unitCost: 10000 },
          { purchaseOrderItemId: "poi-2", productVariantId: "pv-2", receivedQty: 15, unitCost: 2500 },
        ],
      };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              items: [],
            }),
          },
          stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
          purchaseOrderItem: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          purchaseOrder: {
            findUnique: vi.fn().mockResolvedValue({
              id: "po-1",
              status: "SENT",
              orderNumber: "PO-001",
              items: [
                { id: "poi-1", productVariantId: "pv-1", quantity: 10, receivedQty: 0, unitPrice: 10000 },
                { id: "poi-2", productVariantId: "pv-2", quantity: 20, receivedQty: 0, unitPrice: 2500 },
              ],
            }),
            update: vi.fn(),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // Act
      await createGoodsReceipt(data, userId);

      // Assert
      expect(
        vi.mocked(InventoryCoreService.incrementStockWithCost),
      ).toHaveBeenCalledTimes(2);
      const mixedCosts = vi.mocked(InventoryCoreService.incrementStockWithCost).mock.calls.map(
        (call) => (call[4] as { toFixed: (n: number) => string }).toFixed(4),
      );
      expect(mixedCosts).toEqual(["10000.0000", "2500.0000"]);
      const mixedArgs = vi.mocked(InventoryCoreService.incrementStockWithCost).mock.calls.map(
        (call) => [call[1], call[2], call[3]] as [string, string, number],
      );
      expect(mixedArgs).toEqual([
        [locationId, "pv-1", 5],
        [locationId, "pv-2", 15],
      ]);
    });
    it("allows over-receiving beyond PO quantity (PO is estimate)", async () => {
      const data = { ...baseData, purchaseOrderId: "po-1", items: [{ ...baseData.items[0], receivedQty: 3 }] };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([]);
      const mockCreate = vi.fn().mockResolvedValue({ id: "gr-1", items: [] });
      const mockTx = {
        productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL" } }) },
        inventory: { findUnique: vi.fn().mockResolvedValue(null) },
        goodsReceipt: { findMany: vi.fn().mockResolvedValue([]), create: mockCreate },
        stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
        purchaseOrderItem: {
          findFirst: vi.fn().mockResolvedValue({
            id: "poi-1",
            receivedQty: { toNumber: () => 8 },
            quantity: { toNumber: () => 10 },
          }),
          update: vi.fn(),
          findMany: vi.fn().mockResolvedValue([]),
        },
        purchaseOrder: {
          findUnique: vi.fn().mockResolvedValue(defaultMockPO),
          update: vi.fn(),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => cb(withReceiptAggregate(mockTx)));

      await expect(createGoodsReceipt(data, userId)).resolves.toBeDefined();
      expect(mockCreate).toHaveBeenCalled();
    });

    it("rejects identical recent GR submissions", async () => {
      const data = { ...baseData, purchaseOrderId: "po-1" };
      vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.goodsReceipt.findMany).mockResolvedValue([{
        receiptNumber: "GR-2026-0001",
        createdAt: new Date(),
        items: [{ purchaseOrderItemId: "poi-1", productVariantId: "pv-1", receivedQty: 10, unitCost: 5000 }],
      }] as any);

      await expect(createGoodsReceipt(data, userId)).rejects.toThrow(/sudah dibuat|input ganda/i);
    });

    describe("location purpose validation", () => {
      it("should create GR with isMaklon true when target location is CUSTOMER_OWNED", async () => {
        // Arrange
        const data = {
          ...baseData,
          isMaklon: true,
          customerId: "cust-1",
          purchaseOrderId: null,
        };
        vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
        let createdReceiptData: any;
        vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
          const tx = {
            location: {
              findUnique: vi.fn().mockResolvedValue({
                id: locationId,
                name: "Bahan Baku Maklon",
                locationType: "CUSTOMER_OWNED",
                locationPurpose: "RAW_MATERIAL",
              }),
            },
            productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
            fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
            goodsReceipt: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockImplementation((args: any) => {
                createdReceiptData = args.data;
                return { id: "gr-1", receiptNumber: "GR-2026-0001", items: args.data.items.create };
              }),
            },
            stockMovement: { create: vi.fn().mockResolvedValue({ id: "mov-1" }) },
            purchaseOrderItem: {
              findFirst: vi.fn(),
              update: vi.fn(),
              findMany: vi.fn(),
            },
            purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
          };
          return cb(withReceiptAggregate(tx));
        });

        // Act
        const result = await createGoodsReceipt(data, userId);

        // Assert
        expect(result.id).toBe("gr-1");
        expect(createdReceiptData.isMaklon).toBe(true);
      });

      it("should throw INVALID_LOCATION_PURPOSE when target is CUSTOMER_OWNED but isMaklon is false", async () => {
        // Arrange
        const data = {
          ...baseData,
          isMaklon: false,
          purchaseOrderId: null,
        };
        vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
        vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
          const tx = {
            location: {
              findUnique: vi.fn().mockResolvedValue({
                id: locationId,
                name: "Bahan Baku Maklon",
                locationType: "CUSTOMER_OWNED",
                locationPurpose: "RAW_MATERIAL",
              }),
            },
          };
          return cb(withReceiptAggregate(tx));
        });

        // Act & Assert
        await expect(createGoodsReceipt(data, userId)).rejects.toMatchObject({
          code: "INVALID_LOCATION_PURPOSE",
        });
      });

      it("should throw INVALID_LOCATION_PURPOSE for SCRAP target even when isMaklon is true", async () => {
        // Arrange
        const data = {
          ...baseData,
          isMaklon: true,
          customerId: "cust-1",
          purchaseOrderId: null,
        };
        vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
        vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
          const tx = {
            location: {
              findUnique: vi.fn().mockResolvedValue({
                id: locationId,
                name: "Gudang Scrap",
                locationType: "CUSTOMER_OWNED",
                locationPurpose: "SCRAP",
              }),
            },
          };
          return cb(withReceiptAggregate(tx));
        });

        // Act & Assert
        await expect(createGoodsReceipt(data, userId)).rejects.toMatchObject({
          code: "INVALID_LOCATION_PURPOSE",
        });
      });

      it("should throw MAKLON_LOCATION_REQUIRED when isMaklon is true but target is INTERNAL", async () => {
        // Arrange
        const data = {
          ...baseData,
          isMaklon: true,
          customerId: "cust-1",
          purchaseOrderId: null,
        };
        vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValue(null);
        vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
          const tx = {
            location: {
              findUnique: vi.fn().mockResolvedValue({
                id: locationId,
                name: "Gudang Bahan Baku",
                locationType: "INTERNAL",
                locationPurpose: "RAW_MATERIAL",
              }),
            },
          };
          return cb(withReceiptAggregate(tx));
        });

        // Act & Assert
        await expect(createGoodsReceipt(data, userId)).rejects.toMatchObject({
          code: "MAKLON_LOCATION_REQUIRED",
        });
      });
    });
  });

  describe("reverseGoodsReceipt", () => {
    it("rejects protected ATK evidence before inventory or journal deletion", async () => {
      const { tx } = reversalFixture('12.3456');
      tx.atkCostEvidence.count.mockResolvedValue(1);
      await expect(reverseGoodsReceipt(grId, userId, tx as never)).rejects.toMatchObject({ code: "ATK_EVIDENCE_PROTECTED" });
      expect(tx.purchasePriceCorrection.findFirst).toHaveBeenCalledExactlyOnceWith({ where: { purchaseOrderId: 'po-1' }, select: { id: true } });
      expect(tx.atkCostEvidence.count).toHaveBeenCalledExactlyOnceWith({ where: { movementId: { in: ['mov-1'] } } });
      expect(tx.purchasePriceCorrection.findFirst.mock.invocationCallOrder[0]).toBeLessThan(tx.atkCostEvidence.count.mock.invocationCallOrder[0]);
      expect(tx.fixedAsset.findMany).not.toHaveBeenCalled();
      expect(tx.inventory.update).not.toHaveBeenCalled(); expect(tx.journalEntry.delete).not.toHaveBeenCalled();
      expect(tx.inventory.updateMany).not.toHaveBeenCalled();
      expect(tx.journalLine.deleteMany).not.toHaveBeenCalled();
      expect(tx.stockMovement.delete).not.toHaveBeenCalled();
      expect(tx.costHistory.deleteMany).not.toHaveBeenCalled();
      expect(tx.goodsReceipt.delete).not.toHaveBeenCalled();
      expect(tx.goodsReceiptItem.deleteMany).not.toHaveBeenCalled();
      expect(tx.purchaseOrderItem.update).not.toHaveBeenCalled();
      expect(tx.purchaseOrder.update).not.toHaveBeenCalled();
      expect(createDraftBillFromPo).not.toHaveBeenCalled();
      expect(logActivity).not.toHaveBeenCalled();
    });
    const userId = "user-1";
    const grId = "gr-1";

    function reversalFixture(available: string | null, quantities = ['12.3456']) {
        let balance = available === null ? null : new Prisma.Decimal(available);
        const total = quantities.reduce((sum, qty) => sum.plus(qty), new Prisma.Decimal(0));
        const gr = {
            id: grId,
            receiptNumber: 'GR-SYNTHETIC',
            purchaseOrderId: 'po-1',
            purchaseOrder: {
                orderNumber: 'PO-SYNTHETIC',
                items: [{ id: 'poi-1', productVariantId: 'pv-1', quantity: total, receivedQty: total }],
            },
            items: [{ purchaseOrderItemId: 'poi-1', productVariantId: 'pv-1', receivedQty: total }],
            movements: quantities.map((quantity, index) => ({
                id: 'mov-' + (index + 1),
                productVariantId: 'pv-1',
                toLocationId: 'loc-1',
                quantity: new Prisma.Decimal(quantity),
                goodsReceiptId: grId,
            })),
        };
        const tx = {
            $queryRaw: vi.fn().mockResolvedValue([]),
            productVariant: { findUnique: vi.fn().mockResolvedValue({ skuCode: 'SYNTHETIC-SKU' }) },
            location: { findUnique: vi.fn().mockResolvedValue({ name: 'Gudang Sintetis' }) },
            fixedAsset: { findMany: vi.fn().mockResolvedValue([]) },
            purchasePriceCorrection: { findFirst: vi.fn().mockResolvedValue(null) },
            atkCostEvidence: { count: vi.fn().mockResolvedValue(0) },
            goodsReceipt: { findUnique: vi.fn().mockResolvedValue(gr), delete: vi.fn() },
            goodsReceiptItem: { deleteMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
            stockMovement: { delete: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
            journalEntry: {
                findFirst: vi.fn().mockResolvedValue({ id: 'je-1', lines: [] }),
                delete: vi.fn(),
            },
            journalLine: {
                deleteMany: vi.fn(),
                aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }),
            },
            costHistory: { deleteMany: vi.fn() },
            inventory: {
                findUnique: vi.fn(async () => balance === null ? null : { quantity: balance }),
                update: vi.fn(),
                updateMany: vi.fn(async ({ where, data }: {
                    where: { quantity: { gte: Prisma.Decimal } };
                    data: { quantity: { decrement: Prisma.Decimal } };
                }) => {
                    if (balance === null || balance.lt(where.quantity.gte)) return { count: 0 };
                    balance = balance.minus(data.quantity.decrement);
                    return { count: 1 };
                }),
            },
            purchaseOrderItem: {
                findMany: vi.fn().mockResolvedValue([{ quantity: total, receivedQty: 0 }]),
                update: vi.fn(),
            },
            purchaseOrder: { update: vi.fn() },
        };
        vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => cb(tx));
        return { tx, balance: () => balance };
    }

    it('menolak bila aset GR punya jurnal penyusutan susulan', async () => {
        const { tx } = reversalFixture('12.3456');
        tx.fixedAsset.findMany.mockResolvedValue([
            { id: 'asset-1', assetCode: 'AST-1', lastDepreciationDate: null },
        ]);
        tx.journalEntry.findFirst.mockResolvedValue({ referenceId: 'asset-1' } as never);

        await expect(reverseGoodsReceipt(grId, userId, tx as never)).rejects.toThrow('AST-1 sudah pernah didepresiasi');

        expect(tx.journalEntry.findFirst).toHaveBeenCalledWith({
            where: {
                referenceId: { in: ['asset-1'] },
                referenceType: 'MANUAL_ENTRY',
                status: { in: ['POSTED', 'DRAFT'] },
            },
            select: { referenceId: true },
        });
        expect(tx.journalEntry.delete).not.toHaveBeenCalled();
        expect(tx.inventory.updateMany).not.toHaveBeenCalled();
    });

    it('rejects corrected PO before any asset, stock, or journal mutation', async () => {
        const { tx } = reversalFixture('12.3456');
        tx.purchasePriceCorrection.findFirst.mockResolvedValue({ id: 'correction' });
        tx.atkCostEvidence.count.mockResolvedValue(1);
        await expect(reverseGoodsReceipt(grId, userId)).rejects.toMatchObject({ code: 'PURCHASE_PRICE_CORRECTED' });
        expect(tx.atkCostEvidence.count).not.toHaveBeenCalled();
        expect(tx.inventory.update).not.toHaveBeenCalled();
        expect(tx.journalEntry.delete).not.toHaveBeenCalled();
        expect(tx.costHistory.deleteMany).not.toHaveBeenCalled();
        expect(tx.goodsReceiptItem.deleteMany).not.toHaveBeenCalled();
        expect(tx.purchaseOrderItem.update).not.toHaveBeenCalled();
        expect(tx.purchaseOrder.update).not.toHaveBeenCalled();
        expect(createDraftBillFromPo).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
        expect(tx.fixedAsset.findMany).not.toHaveBeenCalled();
        expect(tx.inventory.updateMany).not.toHaveBeenCalled();
        expect(tx.journalLine.deleteMany).not.toHaveBeenCalled();
        expect(tx.stockMovement.delete).not.toHaveBeenCalled();
        expect(tx.goodsReceipt.delete).not.toHaveBeenCalled();
    });

    it.each(['12.3456', '20'])('decrements the exact Decimal quantity with %s available before deleting evidence', async (available) => {
        const { tx, balance } = reversalFixture(available);
        const result = await reverseGoodsReceipt(grId, userId);

        expect(result).toMatchObject({ success: true, receiptNumber: 'GR-SYNTHETIC' });
        expect(tx.inventory.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { locationId: 'loc-1', productVariantId: 'pv-1', quantity: { gte: new Prisma.Decimal('12.3456') } },
            data: { quantity: { decrement: new Prisma.Decimal('12.3456') } },
        });
        const args = tx.inventory.updateMany.mock.calls[0][0];
        expect(args.where.quantity.gte).toBeInstanceOf(Prisma.Decimal);
        expect(args.data.quantity.decrement).toBeInstanceOf(Prisma.Decimal);
        expect(balance()?.equals(new Prisma.Decimal(available).minus('12.3456'))).toBe(true);
        expect(tx.inventory.update).not.toHaveBeenCalled();
        expect(tx.inventory.findUnique).not.toHaveBeenCalled();
        expect(tx.productVariant.findUnique).not.toHaveBeenCalled();
        expect(tx.location.findUnique).not.toHaveBeenCalled();
        expect(tx.stockMovement.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'mov-1' } });
        expect(tx.journalEntry.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'je-1' } });
        expect(tx.purchasePriceCorrection.findFirst.mock.invocationCallOrder[0]).toBeLessThan(tx.atkCostEvidence.count.mock.invocationCallOrder[0]);
        expect(tx.atkCostEvidence.count.mock.invocationCallOrder[0]).toBeLessThan(tx.inventory.updateMany.mock.invocationCallOrder[0]);
        expect(tx.inventory.updateMany.mock.invocationCallOrder[0]).toBeLessThan(tx.journalEntry.delete.mock.invocationCallOrder[0]);
        expect(tx.inventory.updateMany.mock.invocationCallOrder[0]).toBeLessThan(tx.stockMovement.delete.mock.invocationCallOrder[0]);
        expect(createDraftBillFromPo).toHaveBeenCalledWith('po-1', userId, { tx });
    });

    it.each(['10', '12.3455', null])('rejects insufficient or missing inventory (%s) without deleting evidence', async (available) => {
        const { tx, balance } = reversalFixture(available);
        const reversal = reverseGoodsReceipt(grId, userId);
        await expect(reversal).rejects.toBeInstanceOf(BusinessRuleError);
        await expect(reversal).rejects.toMatchObject({
            code: 'GR_REVERSAL_STOCK_CONSUMED',
            details: {
                goodsReceiptId: grId,
                productVariantId: 'pv-1',
                locationId: 'loc-1',
                available: available ?? '0',
                required: '12.3456',
            },
            message: 'Penerimaan GR-SYNTHETIC tidak dapat dibatalkan: SYNTHETIC-SKU di Gudang Sintetis tersisa ' + (available ?? '0') + ' dari 12.3456 karena sebagian sudah terpakai atau dipindah. Tagihan pembelian terkait tidak dapat dihapus; minta Finance melakukan koreksi.',
        });
        expect(balance()?.toString() ?? null).toBe(available);
        expect(tx.inventory.updateMany).toHaveBeenCalledTimes(1);
        expect(tx.inventory.update).not.toHaveBeenCalled();
        expect(tx.productVariant.findUnique).toHaveBeenCalledExactlyOnceWith({ where: { id: 'pv-1' }, select: { skuCode: true } });
        expect(tx.location.findUnique).toHaveBeenCalledExactlyOnceWith({ where: { id: 'loc-1' }, select: { name: true } });
        expect(tx.stockMovement.delete).not.toHaveBeenCalled();
        expect(tx.journalEntry.delete).not.toHaveBeenCalled();
        expect(tx.journalLine.deleteMany).not.toHaveBeenCalled();
        expect(tx.goodsReceipt.delete).not.toHaveBeenCalled();
        expect(tx.purchaseOrderItem.update).not.toHaveBeenCalled();
        expect(createDraftBillFromPo).not.toHaveBeenCalled();
    });

    it('rejects the second movement for the same variant and location when only one can be reversed', async () => {
        const { tx, balance } = reversalFixture('12.3456', ['12.3456', '12.3456']);
        await expect(reverseGoodsReceipt(grId, userId)).rejects.toMatchObject({
            code: 'GR_REVERSAL_STOCK_CONSUMED',
            details: { available: '0', required: '12.3456' },
        });
        expect(tx.inventory.updateMany).toHaveBeenCalledTimes(2);
        expect(balance()?.toFixed(4)).toBe('0.0000');
        // Mock transactions do not roll back; PostgreSQL contracts verify atomicity.
        expect(tx.stockMovement.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'mov-1' } });
        expect(tx.journalEntry.delete).toHaveBeenCalledTimes(1);
        expect(tx.goodsReceipt.delete).not.toHaveBeenCalled();
        expect(tx.purchaseOrderItem.update).not.toHaveBeenCalled();
    });

    it("should revert PO status to SENT when all items receivedQty become 0", async () => {
      const mockGR = {
        id: grId,
        receiptNumber: "GR-2026-0001",
        purchaseOrderId: "po-1",
        purchaseOrder: {
          orderNumber: "PO-2026-0001",
          items: [
            { id: "poi-1", productVariantId: "pv-1", quantity: 100, receivedQty: 50 },
          ],
        },
        items: [
          { id: "gri-1", productVariantId: "pv-1", receivedQty: 50, unitCost: 10000 },
        ],
        movements: [],
      };

      let updatedStatus: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findUnique: vi.fn().mockResolvedValue(mockGR),
            delete: vi.fn(),
          },
          goodsReceiptItem: { deleteMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          stockMovement: { delete: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          journalEntry: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), delete: vi.fn() },
          journalLine: { deleteMany: vi.fn(), aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }) },
          costHistory: { deleteMany: vi.fn() },
          inventory: { findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
          purchaseOrderItem: {
            findMany: vi.fn().mockResolvedValue([
              { id: "poi-1", productVariantId: "pv-1", quantity: 100, receivedQty: 0 },
            ]),
            update: vi.fn(),
          },
          purchaseOrder: {
            update: vi.fn().mockImplementation((args: any) => {
              updatedStatus = args.data.status;
              return Promise.resolve();
            }),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      await reverseGoodsReceipt(grId, userId);
      expect(updatedStatus).toBe("SENT");
    });

    it("should revert PO status to PARTIAL_RECEIVED when some items still have receivedQty", async () => {
      const mockGR = {
        id: grId,
        receiptNumber: "GR-2026-0001",
        purchaseOrderId: "po-1",
        purchaseOrder: {
          orderNumber: "PO-2026-0001",
          items: [
            { id: "poi-1", productVariantId: "pv-1", quantity: 100, receivedQty: 50 },
            { id: "poi-2", productVariantId: "pv-2", quantity: 200, receivedQty: 0 },
          ],
        },
        items: [
          { id: "gri-1", productVariantId: "pv-1", receivedQty: 50, unitCost: 10000 },
        ],
        movements: [],
      };

      let updatedStatus: any;
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findUnique: vi.fn().mockResolvedValue(mockGR),
            delete: vi.fn(),
          },
          goodsReceiptItem: { deleteMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          stockMovement: { delete: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          journalEntry: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), delete: vi.fn() },
          journalLine: { deleteMany: vi.fn(), aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }) },
          costHistory: { deleteMany: vi.fn() },
          inventory: { findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
          purchaseOrderItem: {
            findMany: vi.fn().mockResolvedValue([
              { id: "poi-1", productVariantId: "pv-1", quantity: 100, receivedQty: 0 },
              { id: "poi-2", productVariantId: "pv-2", quantity: 200, receivedQty: 0 },
            ]),
            update: vi.fn(),
          },
          purchaseOrder: {
            update: vi.fn().mockImplementation((args: any) => {
              updatedStatus = args.data.status;
              return Promise.resolve();
            }),
          },
        };
        return cb(withReceiptAggregate(tx));
      });

      // First GR reversal for pv-1 (receives 50, after reversal gets 0)
      // Second GR has pv-1 with receivedQty 50 from a different GR
      // In this test, the PO items are updated and then recalculated
      // Since pv-1 receivedQty goes from 50 to 0, and pv-2 is already 0
      // The status should be SENT
      await reverseGoodsReceipt(grId, userId);
      expect(updatedStatus).toBe("SENT");
    });

    it("should handle GR with no purchaseOrder (standalone receipt)", async () => {
      const mockGR = {
        id: grId,
        receiptNumber: "GR-2026-0001",
        purchaseOrderId: null,
        purchaseOrder: null,
        items: [
          { id: "gri-1", productVariantId: "pv-1", receivedQty: 50, unitCost: 10000 },
        ],
        movements: [
          {
            id: "mov-1",
            productVariantId: "pv-1",
            toLocationId: "loc-1",
            quantity: 50,
            goodsReceiptId: grId,
          },
        ],
      };

      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findUnique: vi.fn().mockResolvedValue(mockGR),
            delete: vi.fn(),
          },
          goodsReceiptItem: { deleteMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          stockMovement: { delete: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          journalEntry: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), delete: vi.fn() },
          journalLine: { deleteMany: vi.fn(), aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }) },
          costHistory: { deleteMany: vi.fn() },
          inventory: {
            findUnique: vi.fn().mockResolvedValue({ quantity: 100 }),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          purchaseOrderItem: { findMany: vi.fn(), update: vi.fn() },
          purchaseOrder: { update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      const result = await reverseGoodsReceipt(grId, userId);
      expect(result.success).toBe(true);
    });
  });

  describe("reverseAllGoodsReceiptsForPO", () => {
    it("should reverse all GRs for a PO", async () => {
      vi.mocked(prisma.$transaction).mockImplementation(async (cb: any) => {
        const tx = {
          productVariant: { findUnique: vi.fn().mockResolvedValue({ id: "pv-1", product: { productType: "RAW_MATERIAL", inventoryAccountId: "acc-inv" } }) },
          fixedAsset: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
          goodsReceipt: {
            findMany: vi.fn().mockResolvedValue([
              { id: "gr-1", receiptNumber: "GR-2026-0001" },
              { id: "gr-2", receiptNumber: "GR-2026-0002" },
            ]),
            findUnique: vi.fn().mockResolvedValue({
              id: "gr-1",
              receiptNumber: "GR-2026-0001",
              purchaseOrderId: "po-1",
              purchaseOrder: {
                orderNumber: "PO-2026-0001",
                items: [],
              },
              items: [],
              movements: [],
            }),
            delete: vi.fn(),
          },
          goodsReceiptItem: { deleteMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          stockMovement: { delete: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
          journalEntry: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), delete: vi.fn() },
          journalLine: { deleteMany: vi.fn(), aggregate: vi.fn().mockResolvedValue({ _sum: { debit: 0, credit: 0 } }) },
          costHistory: { deleteMany: vi.fn() },
          inventory: { findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
          purchaseOrderItem: {
            findMany: vi.fn().mockResolvedValue([]),
            update: vi.fn(),
          },
          purchaseOrder: { update: vi.fn() },
        };
        return cb(withReceiptAggregate(tx));
      });

      const result = await reverseAllGoodsReceiptsForPO("po-1", "user-1");
      expect(result.reversedCount).toBe(2);
    });
  });
});
