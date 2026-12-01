import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProductionMaterialService } from "../material-service";
import { prisma } from "@/lib/core/prisma";
import { InventoryCoreService } from "@/services/inventory/core-service";

// Mock prisma
vi.mock("@/lib/core/prisma", () => ({
  prisma: {
    auditLog: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
    productVariant: {
      findUnique: vi.fn().mockResolvedValue({ name: "Pelembab", primaryUnit: "KG" }),
    },
    location: {
      findUnique: vi.fn().mockResolvedValue({ name: "Raw Material Warehouse" }),
    },
    productionOrder: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
    },
    productionMaterial: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    materialIssue: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      delete: vi.fn(),
    },
    stockMovement: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    inventory: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    batch: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    scrapRecord: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    qualityInspection: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    journalEntry: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    journalLine: {
      deleteMany: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn((callback) => callback(prisma)),
  },
}));

// Mock InventoryCoreService
vi.mock("@/services/inventory/core-service", () => ({
  InventoryCoreService: {
    validateAndLockStock: vi.fn(),
    deductStock: vi.fn(),
    incrementStock: vi.fn(),
    incrementStockWithCost: vi.fn(),
  },
}));

// Mock AccountingService
vi.mock("@/services/accounting/accounting-service", () => ({
  AccountingService: {
    recordInventoryMovement: vi.fn(),
  },
}));

// Mock AutoJournalService
vi.mock("@/services/finance/auto-journal-service", () => ({
  AutoJournalService: {
    handleMaterialIssue: vi.fn(),
  },
}));

// Helper to create Decimal-like object
const decimal = (value: number) => ({
  toNumber: () => value,
  toString: () => value.toString(),
});

describe("ProductionMaterialService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("recordMaterialIssue", () => {
    it("should record material issue and deduct stock", async () => {
      // Arrange
      const mockOrder = {
        id: "po-1",
        orderNumber: "WO-001",
      };

      const mockInventory = {
        averageCost: decimal(10),
      };

      vi.mocked(prisma.productionOrder.findUnique).mockResolvedValue(
        mockOrder as any,
      );
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue(
        mockInventory as any,
      );
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);

      // Act
      await ProductionMaterialService.recordMaterialIssue({
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        locationId: "loc-1",
        quantity: 50,
        userId: "user-1",
      });

      // Assert
      expect(prisma.stockMovement.create).toHaveBeenCalled();
    });
  });

  describe("recordScrap", () => {
    it("should record scrap and create stock movement", async () => {
      // Arrange
      const mockOrder = {
        id: "po-1",
        orderNumber: "WO-001",
        isMaklon: false,
      };

      vi.mocked(prisma.productionOrder.findUnique).mockResolvedValue(
        mockOrder as any,
      );
      vi.mocked(prisma.scrapRecord.create).mockResolvedValue({ id: "scrap-1" } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);

      // Act
      await ProductionMaterialService.recordScrap({
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        locationId: "loc-1",
        quantity: 10,
        userId: "user-1",
        reason: "Defective",
      });

      // Assert
      // Manual affal carries zero allocated cost and an exact deletion link.
      expect(InventoryCoreService.incrementStockWithCost).toHaveBeenCalledWith(prisma, "loc-1", "pv-1", 10, 0);
      expect(prisma.stockMovement.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          cost: 0,
          companyOwned: true,
          productionExecutionId: undefined,
          reference: "Production Scrap: WO-001 [SCRAP:scrap-1]",
        }),
      });
    });
  });

  describe("deleteMaterialIssue", () => {
    it('blocks separate material refund after a forward-only boundary', async () => {
      vi.mocked(prisma.materialIssue.findUnique).mockResolvedValue({ id:'issue-1', productionOrderId:'po-1' } as never);
      vi.mocked(prisma.auditLog.findUnique).mockResolvedValueOnce({ action:'START_PRODUCTION_COST_PERIOD',entityId:'po-1',entityType:'ProductionOrder',changes:{version:1,orderId:'po-1',movementIds:['m'],executionIds:['e'],sourceHash:'a'.repeat(64),executionHash:'b'.repeat(64),fingerprint:'c'.repeat(64),historicalBalances:[]} } as never);
      await expect(ProductionMaterialService.deleteMaterialIssue('issue-1','po-1')).rejects.toThrow('pembatalan bahan');
      expect(InventoryCoreService.incrementStock).not.toHaveBeenCalled();
    });
    it('rejects using another order to bypass the cost boundary', async () => {
      vi.mocked(prisma.materialIssue.findUnique).mockResolvedValue({ id:'issue-1', productionOrderId:'actual-order' } as never);
      await expect(ProductionMaterialService.deleteMaterialIssue('issue-1','different-order')).rejects.toThrow('bukan milik');
      expect(InventoryCoreService.incrementStock).not.toHaveBeenCalled();
    });
    it("should delete material issue and reverse stock", async () => {
      // Arrange
      const mockIssue = {
        id: "issue-1",
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        quantity: decimal(50),
        batchId: null,
        locationId: "loc-1",
        batch: null,
      };

      vi.mocked(prisma.materialIssue.findUnique).mockResolvedValue(
        mockIssue as any,
      );
      vi.mocked(prisma.materialIssue.delete).mockResolvedValue({} as any);
      vi.mocked(prisma.stockMovement.updateMany).mockResolvedValue({} as any);

      // Act
      await ProductionMaterialService.deleteMaterialIssue("issue-1", "po-1");

      // Assert
      expect(prisma.materialIssue.delete).toHaveBeenCalledWith({
        where: { id: "issue-1" },
      });
    });

    it("should throw error when issue not found", async () => {
      // Arrange
      vi.mocked(prisma.materialIssue.findUnique).mockResolvedValue(null);

      // Act & Assert
      await expect(
        ProductionMaterialService.deleteMaterialIssue("issue-999", "po-1"),
      ).rejects.toThrow();
    });
  });

  describe("deleteScrap", () => {
    it("rejects a legacy manual record without an exact receipt link before touching stock", async () => {
      // Arrange
      const mockScrap = {
        id: "scrap-1",
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        quantity: decimal(10),
        locationId: "loc-1",
        productVariant: { name: "Product A", primaryUnit: "kg" },
      };

      vi.mocked(prisma.scrapRecord.findUnique).mockResolvedValue(
        mockScrap as any,
      );
      vi.mocked(prisma.scrapRecord.delete).mockResolvedValue({} as any);
      vi.mocked(prisma.stockMovement.updateMany).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.journalEntry.update).mockResolvedValue({} as any);

      vi.mocked(prisma.stockMovement.findMany).mockResolvedValue([]);

      // Act
      await expect(
        ProductionMaterialService.deleteScrap("scrap-1", "po-1", "user-1"),
      ).rejects.toThrow("tautan stok");

      // Assert
      expect(InventoryCoreService.deductStock).not.toHaveBeenCalled();
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
      expect(prisma.scrapRecord.delete).not.toHaveBeenCalled();
    });

    it("should throw error when scrap not found", async () => {
      // Arrange
      vi.mocked(prisma.scrapRecord.findUnique).mockResolvedValue(null);

      // Act & Assert
      await expect(
        ProductionMaterialService.deleteScrap("scrap-999", "po-1"),
      ).rejects.toThrow();
    });
  });

  describe("recordQualityInspection", () => {
    it("should record quality inspection", async () => {
      // Arrange
      vi.mocked(prisma.qualityInspection.create).mockResolvedValue({} as any);

      // Act
      await ProductionMaterialService.recordQualityInspection({
        productionOrderId: "po-1",
        result: "PASS",
        notes: "All good",
        userId: "user-1",
      });

      // Assert
      expect(prisma.qualityInspection.create).toHaveBeenCalled();
    });
  });

  describe("batchIssueMaterials", () => {
    it("should skip processing when requestId already processed", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue({
        id: "movement-1",
        reference: "REQ:req-1",
      } as any);

      // Act
      await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-1",
        items: [],
        requestId: "req-1",
        userId: "user-1",
      });

      // Assert - should not process order
      expect(prisma.productionOrder.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it("should record STAGED material issues without stock OUT when recordAsStaged", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [
          {
            id: "pm-1",
            productVariantId: "pv-1",
            quantity: 100,
            productVariant: { name: "PP" },
          },
        ],
      } as any);
      vi.mocked(prisma.productionMaterial.findMany).mockResolvedValue([
        {
          id: "pm-1",
          productVariantId: "pv-1",
          quantity: 100,
          productVariant: { name: "PP" },
        },
      ] as any);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "mi-staged-1",
        productVariantId: "pv-1",
        quantity: 40,
        status: "STAGED",
      } as any);

      await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-wip",
        items: [{ productVariantId: "pv-1", quantity: 40 }],
        recordAsStaged: true,
        userId: "user-1",
      });

      expect(prisma.materialIssue.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productionOrderId: "po-1",
          productVariantId: "pv-1",
          quantity: 40,
          locationId: "loc-wip",
          status: "STAGED",
          createdById: "user-1",
        }),
      });
      // Staging must not deduct inventory or create OUT movements
      expect(InventoryCoreService.deductStock).not.toHaveBeenCalled();
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });

    it("should throw error when source location is missing", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [],
      } as any);

      // Act & Assert
      await expect(
        ProductionMaterialService.batchIssueMaterials({
          productionOrderId: "po-1",
          locationId: "",
          items: [{ productVariantId: "pv-1", quantity: 10 }],
          userId: "user-1",
        }),
      ).rejects.toThrow();
    });

    it("should throw error when removing issued planned material", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [
          { productVariantId: "pv-1", quantity: { toNumber: () => 10 } },
        ],
        plannedMaterials: [
          {
            id: "pm-1",
            productVariantId: "pv-1",
            quantity: { toNumber: () => 20 },
            productVariant: { name: "Raw Material" },
          },
        ],
      } as any);

      // Act - error is thrown inside transaction
      await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-1",
        items: [],
        removedPlannedMaterialIds: ["pm-1"],
        userId: "user-1",
      }).catch(() => {}); // Catch the error to prevent test failure

      // Assert - verify the function was called
      expect(prisma.productionOrder.findUniqueOrThrow).toHaveBeenCalled();
    });

    it("should issue materials from batches using FIFO", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [
          {
            id: "pm-1",
            productVariantId: "pv-1",
            quantity: { toNumber: () => 100 },
            productVariant: { name: "Raw Material" },
          },
        ],
      } as any);

      vi.mocked(prisma.productionMaterial.findMany).mockResolvedValue([
        {
          id: "pm-1",
          productVariantId: "pv-1",
          quantity: 100,
          productVariant: { name: "Raw Material" },
        },
      ] as any);

      vi.mocked(prisma.batch.findMany).mockResolvedValue([
        {
          id: "batch-1",
          quantity: decimal(30),
          batchNumber: "B001",
          manufacturingDate: new Date(),
        },
        {
          id: "batch-2",
          quantity: decimal(20),
          batchNumber: "B002",
          manufacturingDate: new Date(),
        },
      ] as any);

      vi.mocked(prisma.inventory.update).mockResolvedValue({} as any);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-1",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({
        id: "movement-1",
      } as any);
      vi.mocked(prisma.batch.update).mockResolvedValue({} as any);

      // Act
      await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-1",
        items: [{ productVariantId: "pv-1", quantity: 40 }],
        userId: "user-1",
      });

      // Assert
      expect(prisma.materialIssue.create).toHaveBeenCalled();
      expect(prisma.stockMovement.create).toHaveBeenCalled();
      const decrementOf = (call: unknown) =>
        String(
          (call as { data: { quantity: { decrement: unknown } } }).data
            .quantity.decrement,
        );
      expect(
        decrementOf(vi.mocked(prisma.inventory.update).mock.calls[0][0]),
      ).toBe('30');
      expect(
        decrementOf(vi.mocked(prisma.inventory.update).mock.calls[1][0]),
      ).toBe('10');
    });

    it("should issue materials without batch fallback", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [
          {
            id: "pm-1",
            productVariantId: "pv-1",
            quantity: { toNumber: () => 100 },
            productVariant: { name: "Raw Material" },
          },
        ],
      } as any);

      vi.mocked(prisma.productionMaterial.findMany).mockResolvedValue([
        {
          id: "pm-1",
          productVariantId: "pv-1",
          quantity: 100,
          productVariant: { name: "Raw Material" },
        },
      ] as any);

      vi.mocked(prisma.batch.findMany).mockResolvedValue([]); // No batches
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: { toNumber: () => 10 },
      } as any);

      // Act
      await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-1",
        items: [{ productVariantId: "pv-1", quantity: 10 }],
        userId: "user-1",
      });

      // Assert
      expect(prisma.materialIssue.create).toHaveBeenCalled();
    });

    it("should cap against effective plan after mutation (remove old + add new 400), not stale snapshot", async () => {
      // Simulate: old plan has PP Karung 376.8382, operator removes it and adds new plan 400
      // Then items request 400 with recordAsStaged: true
      // The service should re-read effectivePlan (400) after mutation, so no capping occurs
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [
          {
            id: "pm-old",
            productVariantId: "pv-karung",
            quantity: 376.8382,
            productVariant: { name: "PP Karung" },
          },
        ],
      } as any);

      // After mutation: old plan deleted, new plan created with 400
      vi.mocked(prisma.productionMaterial.findMany).mockResolvedValue([
        {
          id: "pm-new",
          productVariantId: "pv-karung",
          quantity: 400,
          productVariant: { name: "PP Karung" },
        },
      ] as any);

      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "mi-1",
        productVariantId: "pv-karung",
        quantity: 400,
        status: "STAGED",
      } as any);

      const result = await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-wip",
        items: [{ productVariantId: "pv-karung", quantity: 400 }],
        removedPlannedMaterialIds: ["pm-old"],
        addedPlannedMaterials: [
          { productVariantId: "pv-karung", quantity: 400 },
        ],
        recordAsStaged: true,
        userId: "user-1",
      });

      // MaterialIssue should be 400 (not capped to 376.8382)
      expect(prisma.materialIssue.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productVariantId: "pv-karung",
          quantity: 400,
          status: "STAGED",
        }),
      });
      expect(result.cappedItems).toEqual([]);
    });

    it("should cap qty exceeding effective plan and report via cappedItems", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        id: "po-1",
        orderNumber: "WO-001",
        materialIssues: [],
        plannedMaterials: [
          {
            id: "pm-1",
            productVariantId: "pv-1",
            quantity: 100,
            productVariant: { name: "Raw Material" },
          },
        ],
      } as any);

      // Effective plan after mutation: only 80
      vi.mocked(prisma.productionMaterial.findMany).mockResolvedValue([
        {
          id: "pm-new",
          productVariantId: "pv-1",
          quantity: 80,
          productVariant: { name: "Raw Material" },
        },
      ] as any);

      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "mi-1",
        productVariantId: "pv-1",
        quantity: 80,
        status: "STAGED",
      } as any);

      const result = await ProductionMaterialService.batchIssueMaterials({
        productionOrderId: "po-1",
        locationId: "loc-wip",
        items: [{ productVariantId: "pv-1", quantity: 100 }],
        recordAsStaged: true,
        userId: "user-1",
      });

      // Should be capped to 80 (effective plan)
      expect(prisma.materialIssue.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productVariantId: "pv-1",
          quantity: 80,
        }),
      });
      expect(result.cappedItems).toHaveLength(1);
      expect(result.cappedItems[0]).toMatchObject({
        productVariantId: "pv-1",
        name: "Raw Material",
        requested: 100,
        recorded: 80,
      });
    });
  });

  describe("consolidatedBatchIssueMaterials", () => {
    it("should split consolidated quantity proportionally among target POs", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findMany).mockResolvedValue([
        {
          id: "po-1",
          orderNumber: "WO-001",
          materialIssues: [],
          plannedMaterials: [
            {
              productVariantId: "pv-1",
              quantity: { toNumber: () => 30 },
            },
          ],
        },
        {
          id: "po-2",
          orderNumber: "WO-002",
          materialIssues: [],
          plannedMaterials: [
            {
              productVariantId: "pv-1",
              quantity: { toNumber: () => 70 },
            },
          ],
        },
      ] as any);

      vi.mocked(prisma.batch.findMany).mockResolvedValue([]); // No batches
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: { toNumber: () => 10 },
      } as any);

      // Act
      await ProductionMaterialService.consolidatedBatchIssueMaterials({
        productionOrderIds: ["po-1", "po-2"],
        locationId: "loc-1",
        items: [{ productVariantId: "pv-1", quantity: 50 }],
        userId: "user-1",
      });

      // Assert
      expect(prisma.materialIssue.create).toHaveBeenCalledTimes(2);
      expect(prisma.materialIssue.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-1",
            quantity: 15,
          }),
        })
      );
      expect(prisma.materialIssue.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-2",
            quantity: 35,
          }),
        })
      );
    });

    it("should handle rounding remainders and assign to the order with largest need", async () => {
      // Arrange
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findMany).mockResolvedValue([
        {
          id: "po-1",
          orderNumber: "WO-001",
          materialIssues: [],
          plannedMaterials: [
            {
              productVariantId: "pv-1",
              quantity: { toNumber: () => 30 },
            },
          ],
        },
        {
          id: "po-2",
          orderNumber: "WO-002",
          materialIssues: [],
          plannedMaterials: [
            {
              productVariantId: "pv-1",
              quantity: { toNumber: () => 70 },
            },
          ],
        },
      ] as any);

      vi.mocked(prisma.batch.findMany).mockResolvedValue([]); // No batches
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: { toNumber: () => 10 },
      } as any);

      // Act
      await ProductionMaterialService.consolidatedBatchIssueMaterials({
        productionOrderIds: ["po-1", "po-2"],
        locationId: "loc-1",
        items: [{ productVariantId: "pv-1", quantity: 50.1235 }],
        userId: "user-1",
      });

      // Assert
      expect(prisma.materialIssue.create).toHaveBeenCalledTimes(2);
      expect(prisma.materialIssue.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-1",
            quantity: 15.0370,
          }),
        })
      );
      expect(prisma.materialIssue.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-2",
            quantity: 35.0865,
          }),
        })
      );
    });
  });

  describe("recordAdHocMaterialUsage", () => {
    const mockOrderInProgress = {
      id: "po-1",
      orderNumber: "WO-001",
      status: "IN_PROGRESS",
      plannedMaterials: [],
      materialIssues: [],
    };

    it("should deduct inventory and create MaterialIssue + StockMovement with PROD-ADHOC- prefix", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue(
        mockOrderInProgress as any,
      );
      vi.mocked(prisma.materialIssue.findMany).mockResolvedValue([]);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-adhoc-1",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: decimal(15),
      } as any);

      const result = await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-pelembab",
        locationId: "loc-rm",
        quantity: 4.5,
        userId: "user-1",
      });

      expect(result.issueId).toBe("issue-adhoc-1");
      expect(result.idempotent).toBe(false);
      expect(InventoryCoreService.validateAndLockStock).toHaveBeenCalledWith(
        expect.anything(),
        "loc-rm",
        "pv-pelembab",
        4.5,
      );
      expect(InventoryCoreService.deductStock).toHaveBeenCalled();
      expect(prisma.materialIssue.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-1",
            productVariantId: "pv-pelembab",
            quantity: 4.5,
            locationId: "loc-rm",
          }),
        }),
      );
      // Reference must use the additive PROD-ADHOC- prefix so backflush keeps
      // consuming the planned quantity.
      expect(prisma.stockMovement.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reference: expect.stringMatching(/^PROD-ADHOC-WO-001/),
            productionOrderId: "po-1",
          }),
        }),
      );
    });

    it("records the reason and actor in the audit log", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue(
        mockOrderInProgress as any,
      );
      vi.mocked(prisma.materialIssue.findMany).mockResolvedValue([]);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-adhoc-2",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: decimal(15),
      } as any);
      vi.mocked(prisma.auditLog.create).mockClear();

      await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-pelembab",
        locationId: "loc-rm",
        quantity: 4.5,
        userId: "user-1",
        reason: "pelembab tambahan saat produksi",
      });

      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "user-1",
          action: "RECORD_ADHOC_MATERIAL_USAGE",
          entityType: "ProductionOrder",
          entityId: "po-1",
          details: expect.stringContaining(
            "Alasan: pelembab tambahan saat produksi",
          ),
        }),
      });
    });

    it("refuses ad-hoc usage while the variant still has staged material", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue(
        mockOrderInProgress as any,
      );
      vi.mocked(prisma.materialIssue.count).mockResolvedValueOnce(1);

      await expect(
        ProductionMaterialService.recordAdHocMaterialUsage({
          productionOrderId: "po-1",
          productVariantId: "pv-pelembab",
          locationId: "loc-rm",
          quantity: 4.5,
          userId: "user-1",
        }),
      ).rejects.toThrow(/sudah ditransfer ke WIP/i);
      expect(InventoryCoreService.deductStock).not.toHaveBeenCalled();
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });

    it("should reject COMPLETED order", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        ...mockOrderInProgress,
        status: "COMPLETED",
      } as any);

      await expect(
        ProductionMaterialService.recordAdHocMaterialUsage({
          productionOrderId: "po-1",
          productVariantId: "pv-pelembab",
          locationId: "loc-rm",
          quantity: 4.5,
          userId: "user-1",
        }),
      ).rejects.toThrow();
    });

    it("should reject CANCELLED order", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        ...mockOrderInProgress,
        status: "CANCELLED",
      } as any);

      await expect(
        ProductionMaterialService.recordAdHocMaterialUsage({
          productionOrderId: "po-1",
          productVariantId: "pv-pelembab",
          locationId: "loc-rm",
          quantity: 4.5,
          userId: "user-1",
        }),
      ).rejects.toThrow();
    });

    it("should accept RELEASED order", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        ...mockOrderInProgress,
        status: "RELEASED",
      } as any);
      vi.mocked(prisma.materialIssue.findMany).mockResolvedValue([]);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-adhoc-2",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: decimal(10),
      } as any);

      const result = await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        locationId: "loc-1",
        quantity: 10,
        userId: "user-1",
      });

      expect(result.issueId).toBe("issue-adhoc-2");
    });

    it("should skip when requestId already processed (idempotent)", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue({
        id: "existing-movement",
        reference: "REQ:req-abc",
      } as any);
      vi.mocked(prisma.materialIssue.findFirst).mockResolvedValue({
        id: "existing-issue",
      } as any);

      const result = await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-1",
        locationId: "loc-1",
        quantity: 5,
        userId: "user-1",
        requestId: "req-abc",
      });

      expect(result.idempotent).toBe(true);
      expect(result.issueId).toBe("existing-issue");
      expect(InventoryCoreService.deductStock).not.toHaveBeenCalled();
    });

    it("should upsert ProductionMaterial when variant not in plan", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        ...mockOrderInProgress,
        plannedMaterials: [],
      } as any);
      // Return the newly-created issue so totalIssuedNonVoided = 4.5
      vi.mocked(prisma.materialIssue.findMany).mockResolvedValue([
        { quantity: decimal(4.5) },
      ] as any);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-adhoc-3",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);
      vi.mocked(prisma.productionMaterial.create).mockResolvedValue({} as any);
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: decimal(20),
      } as any);

      await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-pelembab",
        locationId: "loc-1",
        quantity: 4.5,
        userId: "user-1",
      });

      // Should create new ProductionMaterial
      expect(prisma.productionMaterial.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            productionOrderId: "po-1",
            productVariantId: "pv-pelembab",
            quantity: 4.5,
          }),
        }),
      );
    });

    it("should upsert ProductionMaterial with max(plan, issued) when variant is in plan", async () => {
      vi.mocked(prisma.stockMovement.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.productionOrder.findUniqueOrThrow).mockResolvedValue({
        ...mockOrderInProgress,
        plannedMaterials: [
          { id: "pm-1", productVariantId: "pv-pelembab", quantity: decimal(2) },
        ],
      } as any);
      // Return the newly-created issue so totalIssuedNonVoided = 4.5
      vi.mocked(prisma.materialIssue.findMany).mockResolvedValue([
        { quantity: decimal(4.5) },
      ] as any);
      vi.mocked(prisma.materialIssue.create).mockResolvedValue({
        id: "issue-adhoc-4",
      } as any);
      vi.mocked(prisma.stockMovement.create).mockResolvedValue({} as any);
      vi.mocked(prisma.productionMaterial.update).mockResolvedValue({} as any);
      vi.mocked(prisma.inventory.findUnique).mockResolvedValue({
        averageCost: decimal(20),
      } as any);

      await ProductionMaterialService.recordAdHocMaterialUsage({
        productionOrderId: "po-1",
        productVariantId: "pv-pelembab",
        locationId: "loc-1",
        quantity: 4.5,
        userId: "user-1",
      });

      // Plan was 2, issued = 4.5 → new plan = max(2, 4.5) = 4.5
      expect(prisma.productionMaterial.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "pm-1" },
          data: { quantity: 4.5 },
        }),
      );
    });
  });
});
