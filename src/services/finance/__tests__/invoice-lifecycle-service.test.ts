import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { InvoiceStatus, JournalStatus, Prisma } from "@prisma/client";

import {
  generateInvoiceNumber,
  createInvoiceWithNumberRetry,
  createInvoice,
  updateInvoiceStatus,
  createDraftInvoiceFromOrder,
  updateDraftSalesInvoiceDate,
  calculateSalesInvoiceTotalFromDelivered,
  updateSalesInvoiceDueDate,
} from "../invoice-lifecycle-service";
import { prisma } from "@/lib/core/prisma";
import { snapshotFixture } from '@/lib/finance/__tests__/invoice-snapshot-fixture';
// Lifecycle wrapper tests keep their existing amount fixtures. Real item attribution,
// legacy rejection and immutable invoice history are covered by snapshot service + PostgreSQL tests.
vi.mock('../invoice-snapshot-service', () => ({ buildInvoiceSnapshot: async (tx: unknown, id: string, invoices: { id: string; totalAmount: unknown; roundingAmount?: unknown }[], draftId?: string) => {
    const total = await calculateSalesInvoiceTotalFromDelivered(id, tx as never);
    const num = (v: unknown) => typeof (v as { toNumber?: unknown })?.toNumber === 'function' ? (v as { toNumber(): number }).toNumber() : Number(v ?? 0);
    const prior = invoices.filter(i => i.id !== draftId).reduce((sum, i) => sum + num(i.totalAmount) - num(i.roundingAmount), 0);
    const amount = Math.max(0, total - prior).toFixed(2);
    return snapshotFixture({ items: [], taxAmount: '0.00', discountAmount: '0.00', shippingAmount: amount, commercialTotal: amount });
} }));
import { logActivity } from "@/lib/tools/audit";
import { AutoJournalService } from "../auto-journal-service";

// Mock prisma
vi.mock("@/lib/core/prisma", () => ({
  getTenantDbFromContext: () => prisma,
  prisma: {
    $transaction: vi.fn(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)),
    $queryRaw: vi.fn(),
    invoice: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    payment: { aggregate: vi.fn() },
    salesOrder: {
      findUnique: vi.fn(),
    },
    journalEntry: {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

vi.mock('../invoice-return-basis-capture', () => ({ captureInvoiceReturnBasis: vi.fn().mockResolvedValue('CAPTURED'), refreshDraftInvoiceReturnBasis: vi.fn().mockResolvedValue('CAPTURED') }));

// Mock audit
vi.mock("@/lib/tools/audit", () => ({
  logActivity: vi.fn(),
}));

// Mock auto-journal
vi.mock("../auto-journal-service", () => ({
  AutoJournalService: {
    handleSalesInvoiceCreated: vi.fn().mockResolvedValue(undefined),
  },
}));

import { postSalesInvoiceJournal } from '../sales-recognition-service';
vi.mock('../sales-recognition-service', () => ({
  lockSalesInvoice: async (_tx: unknown, id: string) => {
    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) throw new Error('Invoice not found');
    return {
      ...invoice,
      totalAmount: invoice.totalAmount ?? new Prisma.Decimal(1000),
      paidAmount: invoice.paidAmount ?? new Prisma.Decimal(0),
      creditedAmount: invoice.creditedAmount ?? new Prisma.Decimal(0),
      priceAdjustmentAmount: invoice.priceAdjustmentAmount ?? new Prisma.Decimal(0),
      dueDate: invoice.dueDate ?? null,
    };
  },
  postSalesInvoiceJournal: vi.fn(),
  requireOpenJournalPeriod: vi.fn(),
  RECOGNIZED_INVOICE_STATUSES: ['UNPAID', 'PARTIAL', 'PAID', 'OVERDUE'],
}));

// Mock logger
vi.mock("@/lib/config/logger", () => ({
  logger: {
    error: vi.fn(),
  },
}));

describe("invoice-lifecycle-service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.payment.aggregate).mockResolvedValue({ _sum: { amount: null } } as never);
    vi.useFakeTimers();
    // Default to a fixed date: 2026-06-24
    vi.setSystemTime(new Date(2026, 5, 24));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("generateInvoiceNumber", () => {
    it("should generate invoice number with sequence 1 when no prior invoices exist", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);

      // Act
      const result = await generateInvoiceNumber();

      // Assert
      expect(result).toBe("1/INV/VI/2026");
      expect(prisma.invoice.findMany).toHaveBeenCalledWith({
        where: { invoiceNumber: { endsWith: "/INV/VI/2026" } },
        select: { invoiceNumber: true },
      });
    });

    it("should increment sequence from the max sequence found", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { invoiceNumber: "5/INV/VI/2026" },
      ] as never);

      // Act
      const result = await generateInvoiceNumber();

      // Assert
      expect(result).toBe("6/INV/VI/2026");
    });

    it("should handle large sequence numbers without zero-padding", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { invoiceNumber: "99/INV/VI/2026" },
      ] as never);

      // Act
      const result = await generateInvoiceNumber();

      // Assert
      expect(result).toBe("100/INV/VI/2026");
    });

    it("should ignore non-numeric prefixes when scanning max sequence", async () => {
      // Arrange - part before first "/" is non-numeric so parseInt returns NaN
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { invoiceNumber: "abc/INV/VI/2026" },
      ] as never);

      // Act
      const result = await generateInvoiceNumber();

      // Assert
      expect(result).toBe("1/INV/VI/2026");
    });

    // Regression: backfill OB insert "05/INV/VIII/2026" dengan createdAt
    // paling baru; generator lama (latest createdAt) menghasilkan nomor yang
    // sudah terpakai → P2002 memblok semua pembuatan invoice. Lihat
    // docs/plan/2026-08-31-fix-invoice-number-collision.md
    it("should use max sequence even when a lower sequence has the latest createdAt", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findMany).mockResolvedValue([
        { invoiceNumber: "79/INV/VI/2026" },
        { invoiceNumber: "05/INV/VI/2026" },
        { invoiceNumber: "6/INV/VI/2026" },
      ] as never);

      // Act
      const result = await generateInvoiceNumber();

      // Assert
      expect(result).toBe("80/INV/VI/2026");
    });
  });

  describe("createInvoiceWithNumberRetry", () => {
    const p2002InvoiceNumber = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed on the fields: (`invoiceNumber`)",
      {
        code: "P2002",
        clientVersion: "5.22.0",
        meta: { target: ["invoiceNumber"] },
      },
    );

    it("should retry and succeed when invoiceNumber collides (P2002)", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findMany)
        .mockResolvedValueOnce([{ invoiceNumber: "5/INV/VI/2026" }] as never)
        .mockResolvedValueOnce([
          { invoiceNumber: "5/INV/VI/2026" },
          { invoiceNumber: "6/INV/VI/2026" },
        ] as never);
      vi.mocked(prisma.invoice.create)
        .mockRejectedValueOnce(p2002InvoiceNumber)
        .mockResolvedValue({
          id: "inv-1",
          invoiceNumber: "7/INV/VI/2026",
        } as never);

      // Act
      const result = await createInvoiceWithNumberRetry((invoiceNumber) =>
        prisma.invoice.create({ data: { invoiceNumber } } as never),
      );

      // Assert
      expect(prisma.invoice.create).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ id: "inv-1", invoiceNumber: "7/INV/VI/2026" });
    });

    it("should not retry for non-P2002 errors", async () => {
      // Arrange
      vi.mocked(prisma.invoice.create).mockRejectedValue(
        new Error("boom") as never,
      );

      // Act & Assert
      await expect(
        createInvoiceWithNumberRetry((invoiceNumber) =>
          prisma.invoice.create({ data: { invoiceNumber } } as never),
        ),
      ).rejects.toThrow("boom");
      expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
    });

    it("should not retry when P2002 target is not invoiceNumber", async () => {
      // Arrange
      const otherP2002 = new Prisma.PrismaClientKnownRequestError("dup", {
        code: "P2002",
        clientVersion: "5.22.0",
        meta: { target: ["salesOrderId"] },
      });
      vi.mocked(prisma.invoice.create).mockRejectedValue(otherP2002 as never);

      // Act & Assert
      await expect(
        createInvoiceWithNumberRetry((invoiceNumber) =>
          prisma.invoice.create({ data: { invoiceNumber } } as never),
        ),
      ).rejects.toBe(otherP2002);
      expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
    });

    it("should throw after exhausting retry attempts", async () => {
      // Arrange
      vi.mocked(prisma.invoice.create).mockRejectedValue(
        p2002InvoiceNumber as never,
      );

      // Act & Assert
      await expect(
        createInvoiceWithNumberRetry((invoiceNumber) =>
          prisma.invoice.create({ data: { invoiceNumber } } as never),
        ),
      ).rejects.toBe(p2002InvoiceNumber);
      expect(prisma.invoice.create).toHaveBeenCalledTimes(3);
    });
  });

  describe("createInvoice", () => {
    const mockSalesOrder = {
      id: "so-1",
      totalAmount: 1000,
      orderNumber: "SO-001",
      customerId: "cust-1",
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 10 }, unitPrice: { toNumber: () => 100 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 0 } },
      ],
      deliveryOrders: [],
    };

    const mockInvoice = {
      id: "inv-1",
      invoiceNumber: "INV-20260624-0001",
      salesOrderId: "so-1",
      totalAmount: 1000,
      status: InvoiceStatus.UNPAID,
    };

    it("should create invoice with calculated due date from term of payment days", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      const result = await createInvoice(
        {
          salesOrderId: "so-1",
          invoiceDate: new Date(2026, 5, 24),
          termOfPaymentDays: 30,
        },
        "user-1",
      );

      // Assert
      expect(result).toEqual(mockInvoice);
      expect(prisma.invoice.create).toHaveBeenCalled();
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.status).toBe(InvoiceStatus.UNPAID);
      expect(createCall.data.paidAmount).toBe(0);
      expect(createCall.data.termOfPaymentDays).toBe(30);
    });

    it("normalizes a UTC-midnight invoice date to the WIB business day", async () => {
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      await createInvoice(
        {
          salesOrderId: "so-1",
          // What the date picker sends for "4 Nov": UTC midnight.
          invoiceDate: new Date("2026-11-04T00:00:00.000Z"),
          termOfPaymentDays: 0,
        },
        "user-1",
      );

      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      // Stored as WIB midnight of the same calendar day (3 Nov 17:00Z).
      expect(createCall.data.invoiceDate).toEqual(
        new Date("2026-11-03T17:00:00.000Z"),
      );
      expect(createCall.data.dueDate).toEqual(
        new Date("2026-11-03T17:00:00.000Z"),
      );
    });

    it("should use explicit dueDate when provided", async () => {
      // Arrange
      const explicitDueDate = new Date(2026, 7, 24);
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createInvoice(
        {
          salesOrderId: "so-1",
          invoiceDate: new Date(2026, 5, 24),
          dueDate: explicitDueDate,
          termOfPaymentDays: 30,
        },
        "user-1",
      );

      // Assert
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.dueDate).toBe(explicitDueDate);
    });

    it("should default termOfPaymentDays to 0 when not provided", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createInvoice(
        {
          salesOrderId: "so-1",
          invoiceDate: new Date(2026, 5, 24),
          termOfPaymentDays: 0,
        },
        "user-1",
      );

      // Assert
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.termOfPaymentDays).toBe(0);
    });

    it("should log activity after invoice creation", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createInvoice(
        {
          salesOrderId: "so-1",
          invoiceDate: new Date(2026, 5, 24),
          termOfPaymentDays: 30,
        },
        "user-1",
      );

      // Assert
      expect(logActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-1",
          action: "CREATE_INVOICE",
          entityType: "Invoice",
          entityId: "inv-1",
        }),
      );
    });

    it("should call AutoJournalService after invoice creation", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createInvoice(
        {
          salesOrderId: "so-1",
          invoiceDate: new Date(2026, 5, 24),
          termOfPaymentDays: 30,
        },
        "user-1",
      );

      expect(AutoJournalService.handleSalesInvoiceCreated).toHaveBeenCalledWith(
        "inv-1", { tx: prisma },
      );
    });

    it("propagates journal failure to roll back invoice creation", async () => {
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(mockSalesOrder as never);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as never);
      vi.mocked(AutoJournalService.handleSalesInvoiceCreated).mockRejectedValueOnce(new Error('Journal failed'));
      await expect(createInvoice({ salesOrderId: 'so-1', invoiceDate: new Date(), termOfPaymentDays: 30 }, 'user-1'))
        .rejects.toThrow('Journal failed');
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(logActivity).not.toHaveBeenCalled();
    });

    it("should throw error when sales order tidak ditemukan", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(null);

      // Act & Assert
      await expect(
        createInvoice(
          {
            salesOrderId: "so-999",
            invoiceDate: new Date(),
            termOfPaymentDays: 0,
          },
          "user-1",
        ),
      ).rejects.toThrow(/tidak ditemukan/i);
    });

    it("should throw error when sales order has no total amount", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
        id: "so-1",
        totalAmount: null,
        orderNumber: "SO-001",
        customerId: "cust-1",
      } as any);

      // Act & Assert
      await expect(
        createInvoice(
          {
            salesOrderId: "so-1",
            invoiceDate: new Date(),
            termOfPaymentDays: 0,
          },
          "user-1",
        ),
      ).rejects.toThrow(/tidak memiliki total amount/i);
    });

    it("should throw error when sales order has no customer", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
        id: "so-1",
        totalAmount: 1000,
        orderNumber: "SO-001",
        customerId: null,
      } as any);

      // Act & Assert
      await expect(
        createInvoice(
          {
            salesOrderId: "so-1",
            invoiceDate: new Date(),
            termOfPaymentDays: 0,
          },
          "user-1",
        ),
      ).rejects.toThrow(
        "Tidak dapat membuat invoice untuk Sales Order tanpa customer",
      );
    });
  });

  describe("updateInvoiceStatus", () => {
    const mockInvoice = {
      id: "inv-1",
      invoiceNumber: "INV-001",
      status: InvoiceStatus.UNPAID,
    };

    it("rejects payment-cache overrides through status changes", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        mockInvoice as any,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      await expect(updateInvoiceStatus(
        { id: 'inv-1', status: InvoiceStatus.PAID, paidAmount: 1000 },
        'user-1',
      )).rejects.toThrow(/pembayaran/i);
      expect(prisma.invoice.update).not.toHaveBeenCalled();
    });

    it("should omit paidAmount when not provided", async () => {
      // A real payment already settled the invoice; status-only never rewrites it.
      vi.mocked(prisma.payment.aggregate).mockResolvedValue({ _sum: { amount: new Prisma.Decimal(1000) } } as never);
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        { ...mockInvoice, paidAmount: new Prisma.Decimal(1000) } as never,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.PAID,
        },
        "user-1",
      );

      // Assert
      const updateCall = vi.mocked(prisma.invoice.update).mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty("paidAmount");
    });

    it("should set journal to POSTED for UNPAID status", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        mockInvoice as any,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.UNPAID,
        },
        "user-1",
      );

      // Assert
      expect(postSalesInvoiceJournal).toHaveBeenCalledWith(prisma, "inv-1", "user-1");
    });

    it("should set journal to POSTED for PARTIAL status", async () => {
      vi.mocked(prisma.payment.aggregate).mockResolvedValue({ _sum: { amount: new Prisma.Decimal(200) } } as never);
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        { ...mockInvoice, paidAmount: new Prisma.Decimal(200) } as never,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.PARTIAL,
        },
        "user-1",
      );

      // Assert
      expect(postSalesInvoiceJournal).toHaveBeenCalledWith(prisma, "inv-1", "user-1");
    });

    it("should set journal to POSTED for OVERDUE status", async () => {
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        { ...mockInvoice, dueDate: new Date('2026-01-01') } as never,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.OVERDUE,
        },
        "user-1",
      );

      // Assert
      expect(postSalesInvoiceJournal).toHaveBeenCalledWith(prisma, "inv-1", "user-1");
    });

    it("should set journal to VOIDED for CANCELLED status", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        mockInvoice as any,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.CANCELLED,
        },
        "user-1",
      );

      // Assert
      expect(prisma.journalEntry.updateMany).toHaveBeenCalledWith({
        where: { referenceId: "inv-1", referenceType: "SALES_INVOICE", status: { not: 'VOIDED' } },
        data: { status: JournalStatus.VOIDED },
      });
    });

    it("rejects downgrading an approved invoice to DRAFT", async () => {
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(mockInvoice as never);
      await expect(updateInvoiceStatus({ id: 'inv-1', status: InvoiceStatus.DRAFT }, 'user-1')).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
      expect(prisma.invoice.update).not.toHaveBeenCalled();
    });

    it("should log activity after status update", async () => {
      vi.mocked(prisma.payment.aggregate).mockResolvedValue({ _sum: { amount: new Prisma.Decimal(1000) } } as never);
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(
        { ...mockInvoice, paidAmount: new Prisma.Decimal(1000) } as never,
      );
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        {
          id: "inv-1",
          status: InvoiceStatus.PAID,
        },
        "user-1",
      );

      // Assert
      expect(logActivity).toHaveBeenCalledWith({
        userId: "user-1",
        action: "UPDATE_INVOICE",
        entityType: "Invoice",
        entityId: "inv-1",
        details: "Invoice INV-001 status updated to PAID",
        fromStatus: mockInvoice.status, toStatus: "PAID", tx: prisma,
      });
    });

    it("should throw error when invoice tidak ditemukan", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue(null);

      // Act & Assert
      await expect(
        updateInvoiceStatus(
          {
            id: "inv-999",
            status: InvoiceStatus.PAID,
          },
          "user-1",
        ),
      ).rejects.toThrow("Invoice");
    });

    it("should allow DRAFT -> UNPAID for STANDARD SO (Konfirmasi Invoice)", async () => {
      // Arrange: STANDARD entrySource — must NOT be blocked by guard
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
        id: "inv-1",
        invoiceNumber: "INV-001",
        status: InvoiceStatus.DRAFT,
        salesOrder: { entrySource: "STANDARD" },
      } as any);
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act
      await updateInvoiceStatus(
        { id: "inv-1", status: InvoiceStatus.UNPAID },
        "user-1",
      );

      // Assert: status change succeeds
      expect(prisma.invoice.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "inv-1" },
          data: expect.objectContaining({ status: InvoiceStatus.UNPAID }),
        }),
      );
    });

    it("should block DRAFT -> UNPAID for EMERGENCY_DISPATCH SO", async () => {
      // Arrange: EMERGENCY_DISPATCH — must still be blocked
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
        id: "inv-2",
        invoiceNumber: "INV-002",
        status: InvoiceStatus.DRAFT,
        salesOrder: { entrySource: "EMERGENCY_DISPATCH" },
      } as any);

      // Act & Assert
      await expect(
        updateInvoiceStatus(
          { id: "inv-2", status: InvoiceStatus.UNPAID },
          "user-1",
        ),
      ).rejects.toThrow(
        "Invoice masih DRAFT. Finance harus approve terlebih dahulu sebelum bisa dibayar.",
      );
    });

    it("should block DRAFT -> PAID for EMERGENCY_DISPATCH and keep INVOICE_DRAFT code", async () => {
      // Arrange
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
        id: "inv-3",
        invoiceNumber: "INV-003",
        status: InvoiceStatus.DRAFT,
        salesOrder: { entrySource: "EMERGENCY_DISPATCH" },
      } as any);

      // Act & Assert
      try {
        await updateInvoiceStatus(
          { id: "inv-3", status: InvoiceStatus.PAID },
          "user-1",
        );
        expect.fail("should have thrown BusinessRuleError");
      } catch (error: any) {
        expect(error.message).toBe(
          "Invoice masih DRAFT. Finance harus approve terlebih dahulu sebelum bisa dibayar.",
        );
        expect(error.code).toBe("INVOICE_DRAFT");
      }
    });

    it("should allow DRAFT -> UNPAID when salesOrder entrySource undefined (fallback)", async () => {
      // Arrange: old invoices or mock without entrySource — treat as non-emergency
      // prisma returns salesOrder with undefined entrySource
      vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
        id: "inv-4",
        invoiceNumber: "INV-004",
        status: InvoiceStatus.DRAFT,
        salesOrder: { entrySource: undefined },
      } as any);
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);
      vi.mocked(prisma.journalEntry.updateMany).mockResolvedValue({ count: 1 });

      // Act — should NOT throw
      await updateInvoiceStatus(
        { id: "inv-4", status: InvoiceStatus.UNPAID },
        "user-1",
      );

      // Assert
      expect(prisma.invoice.update).toHaveBeenCalled();
    });
  });

  describe("createDraftInvoiceFromOrder", () => {
    const mockSalesOrder = {
      id: "so-1",
      totalAmount: 1000,
      orderNumber: "SO-001",
      customerId: "cust-1",
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 10 }, unitPrice: { toNumber: () => 100 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 0 } },
      ],
      deliveryOrders: [],
    };

    const mockInvoice = {
      id: "inv-1",
      invoiceNumber: "INV-20260624-0001",
      status: InvoiceStatus.DRAFT,
    };

    it("should create draft invoice from sales order using delivered qty", async () => {
      // Arrange: no delivered items yet → fallback to SO totalAmount
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      // Assert: no delivered → fallback to SO totalAmount
      expect(result).toEqual(mockInvoice);
      expect(prisma.invoice.create).toHaveBeenCalled();
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.status).toBe(InvoiceStatus.DRAFT);
      expect(createCall.data.paidAmount).toBe(0);
      expect(createCall.data.termOfPaymentDays).toBe(30);
      expect(createCall.data.totalAmount).toBe(1000);
    });

    it("generates the invoice number in the selected document month", async () => {
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);
      const invoiceDate = new Date("2026-09-29T17:00:00.000Z");

      await createDraftInvoiceFromOrder("so-1", "user-1", { invoiceDate });

      expect(prisma.invoice.findMany).toHaveBeenCalledWith({
        where: { invoiceNumber: { endsWith: "/INV/IX/2026" } },
        select: { invoiceNumber: true },
      });
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.invoiceDate).toEqual(invoiceDate);
    });

    it("should log activity after creating draft invoice", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createDraftInvoiceFromOrder("so-1", "user-1");

      // Assert
      expect(logActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-1",
          action: "AUTO_GENERATE_INVOICE",
          entityType: "Invoice",
          entityId: "inv-1",
        }),
      );
    });

    it("should call AutoJournalService after draft invoice creation", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      // Act
      await createDraftInvoiceFromOrder("so-1", "user-1");

      expect(AutoJournalService.handleSalesInvoiceCreated).toHaveBeenCalledWith(
        "inv-1", { tx: prisma },
      );
    });

    it("propagates journal failure to roll back draft creation", async () => {
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(mockSalesOrder as never);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as never);
      vi.mocked(AutoJournalService.handleSalesInvoiceCreated).mockRejectedValueOnce(new Error('Journal failed'));
      await expect(createDraftInvoiceFromOrder('so-1', 'user-1')).rejects.toThrow('Journal failed');
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(logActivity).not.toHaveBeenCalled();
    });

    it("should return undefined when sales order tidak ditemukan", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(null);

      // Act
      const result = await createDraftInvoiceFromOrder("so-999", "user-1");

      // Assert
      expect(result).toBeUndefined();
      expect(prisma.invoice.create).not.toHaveBeenCalled();
    });

    it("should return undefined when sales order has no total amount", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
        ...mockSalesOrder,
        totalAmount: null,
      } as any);

      // Act
      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      // Assert
      expect(result).toBeUndefined();
      expect(prisma.invoice.create).not.toHaveBeenCalled();
    });

    it("should return undefined when sales order has no customer", async () => {
      // Arrange
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
        ...mockSalesOrder,
        customerId: null,
      } as any);

      // Act
      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      // Assert
      expect(result).toBeUndefined();
      expect(prisma.invoice.create).not.toHaveBeenCalled();
    });

    it("should update existing DRAFT invoice total when delivered qty changes", async () => {
      const mockSOWithDelivery = {
        ...mockSalesOrder,
        totalAmount: 1000,
        shippingCost: null,
        items: [
          { productVariantId: 'pv-1', quantity: { toNumber: () => 10 }, unitPrice: { toNumber: () => 100 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 10 } },
        ],
        deliveryOrders: [],
      };

      const existingInvoice = {
        id: "inv-existing",
        invoiceNumber: "INV-001",
        status: "DRAFT",
        totalAmount: { toNumber: () => 800 },
      };

      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSOWithDelivery as any,
      );
      vi.mocked(prisma.invoice.findMany).mockResolvedValueOnce([]).mockResolvedValueOnce([existingInvoice] as never);
      vi.mocked(prisma.invoice.update).mockResolvedValue({} as any);

      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      expect(result).toBeDefined();
      expect(prisma.invoice.update).toHaveBeenCalledWith({
        where: { id: "inv-existing" },
        data: expect.objectContaining({ totalAmount: 1000, commercialSnapshot: expect.any(Object) }),
      });
    });

    it("should not update non-DRAFT invoice", async () => {
      const mockSOWithDelivery = {
        ...mockSalesOrder,
        totalAmount: 1000,
        shippingCost: null,
        items: [
          { productVariantId: 'pv-1', quantity: { toNumber: () => 10 }, unitPrice: { toNumber: () => 100 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 8 } },
        ],
        deliveryOrders: [],
      };

      const existingInvoice = {
        id: "inv-existing",
        invoiceNumber: "INV-001",
        status: "UNPAID",
        totalAmount: { toNumber: () => 1000 },
      };

      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSOWithDelivery as any,
      );
      vi.mocked(prisma.invoice.findMany).mockResolvedValueOnce([]).mockResolvedValueOnce([existingInvoice] as never);

      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      expect(result).toBeDefined();
      expect(prisma.invoice.update).not.toHaveBeenCalled();
      expect(prisma.invoice.create).not.toHaveBeenCalled();
    });

    it("should use delivered qty for invoice total (not SO ordered qty)", async () => {
      const mockSOWithDelivery = {
        id: "so-1",
        totalAmount: 1050000,
        orderNumber: "SO-001",
        customerId: "cust-1",
        customer: { paymentTermDays: 30 },
        shippingCost: { toNumber: () => 50000 },
        items: [
          { productVariantId: 'pv-1', quantity: { toNumber: () => 100 }, unitPrice: { toNumber: () => 10000 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 97 } },
        ],
        deliveryOrders: [
          { totalCharge: { toNumber: () => 50000 }, items: [{ productVariantId: 'pv-1', quantity: { toNumber: () => 97 } }] },
        ],
      };

      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(mockSOWithDelivery as never);
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      const result = await createDraftInvoiceFromOrder("so-1", "user-1");

      expect(result).toBeDefined();
      expect(prisma.invoice.create).toHaveBeenCalled();
      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      expect(createCall.data.totalAmount).not.toBe(1050000);
    });

    it("should calculate due date as 30 days from now", async () => {
      vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(
        mockSalesOrder as any,
      );
      vi.mocked(prisma.invoice.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.invoice.create).mockResolvedValue(mockInvoice as any);

      await createDraftInvoiceFromOrder("so-1", "user-1");

      const createCall = vi.mocked(prisma.invoice.create).mock.calls[0][0];
      const expectedDueDate = new Date(2026, 5, 24 + 30);
      expect(createCall.data.dueDate).toEqual(expectedDueDate);
    });
  });
});

describe("updateDraftSalesInvoiceDate", () => {
  const draft = {
    id: 'inv-1',
    invoiceNumber: '4/INV/IX/2026',
    invoiceDate: new Date('2026-09-27T17:00:00.000Z'),
    dueDate: new Date('2026-10-27T17:00:00.000Z'),
    termOfPaymentDays: 30,
    status: InvoiceStatus.DRAFT,
    paidAmount: new Prisma.Decimal(0),
    creditedAmount: new Prisma.Decimal(0),
    priceAdjustmentAmount: new Prisma.Decimal(0),
    payments: [], priceAdjustments: [], returnAllocations: [],
    customerCreditApplications: [], barterSettlements: [], remittanceItems: [],
    dateCorrection: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(draft as never);
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.invoice.update).mockResolvedValue({
      ...draft, invoiceNumber: '1/INV/X/2026',
    } as never);
    vi.mocked(prisma.journalEntry.findMany).mockResolvedValue([{
      id: 'journal-1', status: JournalStatus.DRAFT,
      entryDate: draft.invoiceDate,
    }] as never);
    vi.mocked(prisma.journalEntry.update).mockResolvedValue({} as never);
  });

  it("atomically synchronizes a cross-month draft date, number, due date, journal, and audit", async () => {
    const target = new Date('2026-10-04T17:00:00.000Z');
    await updateDraftSalesInvoiceDate('inv-1', {
      invoiceDate: target, expectedInvoiceDate: draft.invoiceDate,
      expectedInvoiceNumber: draft.invoiceNumber, reason: 'Barang diambil pelanggan',
    }, 'admin-1');

    expect(prisma.invoice.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'inv-1', status: InvoiceStatus.DRAFT },
      data: expect.objectContaining({ invoiceNumber: '1/INV/X/2026' }),
    }));
    expect(prisma.journalEntry.update).toHaveBeenCalledWith({
      where: { id: 'journal-1' },
      data: expect.objectContaining({
        reference: '1/INV/X/2026',
        description: 'Sales Invoice #1/INV/X/2026',
      }),
    });
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: 'UPDATE_DRAFT_SALES_INVOICE_DATE',
      entityId: 'inv-1', tx: prisma,
    }));
  });

  it("rejects a draft with downstream transactions before any write", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      ...draft, payments: [{ id: 'payment-1' }],
    } as never);
    await expect(updateDraftSalesInvoiceDate('inv-1', {
      invoiceDate: new Date('2026-10-04T17:00:00.000Z'),
      expectedInvoiceDate: draft.invoiceDate,
      expectedInvoiceNumber: draft.invoiceNumber, reason: 'Barang diambil pelanggan',
    }, 'admin-1')).rejects.toThrow(/transaksi turunan/);
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });

  it("rejects a recognized invoice before any write", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      ...draft, status: InvoiceStatus.UNPAID,
    } as never);
    await expect(updateDraftSalesInvoiceDate('inv-1', {
      invoiceDate: new Date('2026-10-04T17:00:00.000Z'),
      expectedInvoiceDate: draft.invoiceDate,
      expectedInvoiceNumber: draft.invoiceNumber, reason: 'Barang diambil pelanggan',
    }, 'admin-1')).rejects.toThrow(/masih DRAFT/);
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });
});

describe("updateSalesInvoiceDueDate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseExisting = {
    id: "inv-1",
    status: InvoiceStatus.UNPAID,
    invoiceDate: new Date(2026, 5, 24),
    termOfPaymentDays: 30,
    invoiceNumber: "INV-001",
  };

  it("should update due date with explicit term", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(baseExisting as any);
    vi.mocked(prisma.invoice.update).mockResolvedValue({
      ...baseExisting,
      termOfPaymentDays: 14,
    } as any);

    const result = await updateSalesInvoiceDueDate(
      "inv-1",
      { termOfPaymentDays: 14 },
      "user-1",
    );

    expect(result).toBeDefined();
    expect(prisma.invoice.update).toHaveBeenCalled();
  });

  it("should use explicit dueDate when provided", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(baseExisting as any);
    vi.mocked(prisma.invoice.update).mockResolvedValue(baseExisting as any);

    const explicit = new Date(2026, 6, 20);
    await updateSalesInvoiceDueDate(
      "inv-1",
      { dueDate: explicit },
      "user-1",
    );

    const updateCall = vi.mocked(prisma.invoice.update).mock.calls[0][0];
    expect(updateCall.data.dueDate).toEqual(explicit);
  });

  it("should calculate dueDate from the immutable invoiceDate + term when no explicit dueDate", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(baseExisting as any);
    vi.mocked(prisma.invoice.update).mockResolvedValue(baseExisting as any);

    await updateSalesInvoiceDueDate(
      "inv-1",
      { termOfPaymentDays: 30 },
      "user-1",
    );

    const call = vi.mocked(prisma.invoice.update).mock.calls[0][0];
    expect(call.data.dueDate).toEqual(new Date(2026, 6, 24));
    expect(call.data).not.toHaveProperty("invoiceDate");
  });

  it("should guard PAID invoices", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      ...baseExisting,
      status: InvoiceStatus.PAID,
    } as any);

    await expect(
      updateSalesInvoiceDueDate("inv-1", { termOfPaymentDays: 10 }, "user-1"),
    ).rejects.toThrow();
  });

  it("should guard CANCELLED invoices", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      ...baseExisting,
      status: InvoiceStatus.CANCELLED,
    } as any);

    await expect(
      updateSalesInvoiceDueDate("inv-1", { termOfPaymentDays: 10 }, "user-1"),
    ).rejects.toThrow();
  });

  it("should throw NotFound when invoice missing", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(null);

    await expect(
      updateSalesInvoiceDueDate("inv-missing", { termOfPaymentDays: 10 }, "user-1"),
    ).rejects.toThrow();
  });

  it("should log activity on success", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(baseExisting as any);
    vi.mocked(prisma.invoice.update).mockResolvedValue(baseExisting as any);

    await updateSalesInvoiceDueDate(
      "inv-1",
      { termOfPaymentDays: 45 },
      "user-1",
    );

    expect(logActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "UPDATE_SALES_INVOICE_DUE_DATE",
        entityType: "Invoice",
        entityId: "inv-1",
        tx: prisma,
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("should allow DRAFT invoices (auto-draft from delivery)", async () => {
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      ...baseExisting,
      status: InvoiceStatus.DRAFT,
    } as any);
    vi.mocked(prisma.invoice.update).mockResolvedValue({
      ...baseExisting,
      status: InvoiceStatus.DRAFT,
    } as any);

    const result = await updateSalesInvoiceDueDate(
      "inv-1",
      { termOfPaymentDays: 14 },
      "user-1",
    );
    expect(result).toBeDefined();
  });
});

describe("calculateSalesInvoiceTotalFromDelivered", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should calculate total from delivered qty with no discount/PPN", async () => {
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
      totalAmount: 1000000,
      shippingCost: null,
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 100 }, unitPrice: { toNumber: () => 10000 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 97 } },
      ],
      deliveryOrders: [],
    } as any);

    const total = await calculateSalesInvoiceTotalFromDelivered("so-1");
    expect(total).toBe(970000);
  });

  it("should calculate total with discount and PPN", async () => {
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
      totalAmount: 1000000,
      shippingCost: null,
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 100 }, unitPrice: { toNumber: () => 10000 }, discountPercent: { toNumber: () => 10 }, taxPercent: { toNumber: () => 11 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 90 } },
      ],
      deliveryOrders: [],
    } as any);

    const total = await calculateSalesInvoiceTotalFromDelivered("so-1");
    expect(total).toBe(899100);
  });

  it("should add DO shipping cost when available", async () => {
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
      totalAmount: 1050000,
      shippingCost: { toNumber: () => 50000 },
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 100 }, unitPrice: { toNumber: () => 10000 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 97 } },
      ],
      deliveryOrders: [
        { totalCharge: { toNumber: () => 50000 }, items: [] },
      ],
    } as any);

    const total = await calculateSalesInvoiceTotalFromDelivered("so-1");
    expect(total).toBe(1020000);
  });

  it("should fallback to SO totalAmount when no delivered qty", async () => {
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue({
      totalAmount: 1000000,
      shippingCost: null,
      items: [
        { productVariantId: 'pv-1', quantity: { toNumber: () => 100 }, unitPrice: { toNumber: () => 10000 }, discountPercent: { toNumber: () => 0 }, taxPercent: { toNumber: () => 0 }, ppnMode: 'EXCLUDE', deliveredQty: { toNumber: () => 0 } },
      ],
      deliveryOrders: [],
    } as any);

    const total = await calculateSalesInvoiceTotalFromDelivered("so-1");
    expect(total).toBe(1000000);
  });

  it("should return 0 when SO not found", async () => {
    vi.mocked(prisma.salesOrder.findUnique).mockResolvedValue(null);
    const total = await calculateSalesInvoiceTotalFromDelivered("so-999");
    expect(total).toBe(0);
  });
});
