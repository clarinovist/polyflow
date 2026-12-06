import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockedTransaction } from "./helpers/mock-prisma-transaction";

vi.mock("@/lib/core/prisma", () => ({
  prisma: {
    $transaction: vi.fn(),
    salesVisit: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    customer: { findUnique: vi.fn() },
    salesRoutePlanItem: { findUnique: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@/lib/tools/audit", () => ({
  logActivity: vi.fn(),
}));

vi.mock("@/services/sales/visit-geofence-settings", () => ({
  readVisitGeofenceConfig: vi.fn(),
}));

import { prisma } from "@/lib/core/prisma";
import { logActivity } from "@/lib/tools/audit";
import { readVisitGeofenceConfig } from "@/services/sales/visit-geofence-settings";
import { startFieldVisit, syncVisitLogs } from "../field-visit-service";
import {
  VISIT_GPS_REQUIRED_MESSAGE,
  VISIT_OFFLINE_NO_GPS_MESSAGE,
  type VisitGeofenceMode,
} from "../visit-geofence";

const SHOP = { id: "cus-1", name: "Toko Contoh", latitude: -6.2, longitude: 106.8 };
const SHOP_WITHOUT_POINT = { id: "cus-1", name: "Toko Contoh", latitude: null, longitude: null };
const AT_SHOP = { latitude: -6.2, longitude: 106.8 };
const NEAR_SHOP = { latitude: -6.2001, longitude: 106.8 }; // roughly 11 m away
const FAR_FROM_SHOP = { latitude: -6.21, longitude: 106.8 }; // roughly 1.1 km away
const BASE_START = { userId: "u1", customerId: "cus-1", clientVisitId: "cv-1" };

function useConfig(mode: VisitGeofenceMode, radiusMeters = 100, maxAccuracyMeters = 100) {
  vi.mocked(readVisitGeofenceConfig).mockResolvedValue({ mode, radiusMeters, maxAccuracyMeters });
}

function arrangeStart(customer: unknown, existing: unknown = null) {
  const create = vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "visit-1",
    ...args.data,
  }));
  const customerFind = vi.fn().mockResolvedValue(customer);
  const tx = {
    salesVisit: { findUnique: vi.fn().mockResolvedValue(existing), create, update: vi.fn() },
    customer: { findUnique: customerFind },
    salesRoutePlanItem: { findUnique: vi.fn(), update: vi.fn() },
  };
  mockedTransaction(prisma.$transaction).mockImplementation(async (fn) => fn(tx));
  return { create, customerFind };
}

function offlineLog(overrides: Record<string, unknown> = {}) {
  return {
    clientVisitId: "cv-off",
    customerId: "cus-1",
    checkInTime: "2026-12-05T02:00:00.000Z",
    checkOutTime: "2026-12-05T02:05:00.000Z",
    durationSeconds: 300,
    latitude: FAR_FROM_SHOP.latitude,
    longitude: FAR_FROM_SHOP.longitude,
    distance: 42,
    notes: null,
    photoUrl: null,
    ...overrides,
  };
}

function arrangeSync(customer: unknown) {
  vi.mocked(prisma.salesVisit.findUnique).mockResolvedValue(null);
  vi.mocked(prisma.customer.findUnique).mockResolvedValue(customer as never);
  vi.mocked(prisma.salesVisit.create).mockImplementation((async (args: { data: Record<string, unknown> }) => ({
    id: "synced-1",
    ...args.data,
  })) as never);
}

describe("startFieldVisit GPS and geofence rules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConfig("enforce");
  });

  it("rejects a check-in without a GPS fix and writes nothing", async () => {
    // Arrange
    const { create } = arrangeStart(SHOP);

    // Act + Assert
    await expect(startFieldVisit({ ...BASE_START, latitude: 0, longitude: 0 })).rejects.toThrow(VISIT_GPS_REQUIRED_MESSAGE);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a non-numeric GPS fix", async () => {
    const { create } = arrangeStart(SHOP);
    await expect(startFieldVisit({ ...BASE_START, latitude: Number.NaN, longitude: 106.8 })).rejects.toThrow(
      VISIT_GPS_REQUIRED_MESSAGE,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("still requires a GPS fix when the geofence is off, because the record needs a real position", async () => {
    useConfig("off");
    const { create } = arrangeStart(SHOP);
    await expect(startFieldVisit({ ...BASE_START, latitude: Number.NaN, longitude: 0 })).rejects.toThrow(
      VISIT_GPS_REQUIRED_MESSAGE,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects an out-of-radius check-in when the geofence is enforced", async () => {
    const { create } = arrangeStart(SHOP);
    await expect(
      startFieldVisit({ ...BASE_START, ...FAR_FROM_SHOP, accuracy: 10 }),
    ).rejects.toMatchObject({ code: "VISIT_LOCATION_REJECTED", message: expect.stringMatching(/^Anda .+ dari titik toko \(batas 100 m\)/) });
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a low-accuracy fix when the geofence is enforced", async () => {
    const { create } = arrangeStart(SHOP);
    await expect(startFieldVisit({ ...BASE_START, ...AT_SHOP, accuracy: 250 })).rejects.toMatchObject({
      code: "VISIT_LOCATION_REJECTED",
      message: "Akurasi GPS 250 m, terlalu lemah. Coba di tempat terbuka.",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("allows an out-of-radius check-in when the geofence only observes and flags it for review", async () => {
    useConfig("observe");
    const { create } = arrangeStart(SHOP);

    const visit = await startFieldVisit({ ...BASE_START, ...FAR_FROM_SHOP, accuracy: 10 });

    expect(visit).toBeDefined();
    const data = create.mock.calls[0][0].data;
    expect(data.reviewStatus).toBe("PENDING");
    expect(data.distance).toBeGreaterThan(100);
    expect(Number.isInteger(data.distance)).toBe(true);
  });

  it("allows an out-of-radius check-in without a review flag when the geofence is off", async () => {
    useConfig("off");
    const { create } = arrangeStart(SHOP);

    await startFieldVisit({ ...BASE_START, ...FAR_FROM_SHOP });

    const data = create.mock.calls[0][0].data;
    expect(data.reviewStatus).toBeUndefined();
    expect(data.distance).toBeGreaterThan(100);
  });

  it("stores the server-measured distance, not a client value", async () => {
    const { create } = arrangeStart(SHOP);

    await startFieldVisit({ ...BASE_START, ...NEAR_SHOP, accuracy: 8 });

    const data = create.mock.calls[0][0].data;
    expect(data.distance).toBeGreaterThan(0);
    expect(data.distance).toBeLessThanOrEqual(100);
    expect(data.reviewStatus).toBeUndefined();
  });

  it("allows a customer without coordinates, stores distance 0 and notes it in the audit trail", async () => {
    const { create } = arrangeStart(SHOP_WITHOUT_POINT);

    await startFieldVisit({ ...BASE_START, ...FAR_FROM_SHOP });

    const data = create.mock.calls[0][0].data;
    expect(data.distance).toBe(0);
    expect(data.reviewStatus).toBeUndefined();
    expect(vi.mocked(logActivity).mock.calls[0][0].details).toContain("tanpa titik koordinat toko");
  });

  it("replays an existing visit without re-checking its location", async () => {
    const existing = { id: "existing" };
    const { create, customerFind } = arrangeStart(SHOP, existing);

    const result = await startFieldVisit({ ...BASE_START, latitude: 0, longitude: 0 });

    expect(result).toBe(existing);
    expect(create).not.toHaveBeenCalled();
    expect(customerFind).not.toHaveBeenCalled();
  });
});

describe("syncVisitLogs GPS and geofence rules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConfig("enforce");
  });

  it("fails an offline log without GPS instead of inventing coordinates", async () => {
    arrangeSync(SHOP);

    const results = await syncVisitLogs("u1", [offlineLog({ latitude: 0, longitude: 0 })]);

    expect(results[0]).toEqual({
      clientVisitId: "cv-off",
      success: false,
      error: VISIT_OFFLINE_NO_GPS_MESSAGE,
    });
    expect(prisma.salesVisit.create).not.toHaveBeenCalled();
  });

  it("records an out-of-radius offline visit for review instead of rejecting it", async () => {
    arrangeSync(SHOP);

    const results = await syncVisitLogs("u1", [offlineLog()]);

    expect(results[0].success).toBe(true);
    const data = vi.mocked(prisma.salesVisit.create).mock.calls[0][0].data as Record<string, unknown>;
    expect(data.reviewStatus).toBe("PENDING");
    expect(data.distance).toBeGreaterThan(100);
  });

  it("keeps the client distance when the customer has no coordinates", async () => {
    arrangeSync(SHOP_WITHOUT_POINT);

    const results = await syncVisitLogs("u1", [offlineLog()]);

    expect(results[0].success).toBe(true);
    const data = vi.mocked(prisma.salesVisit.create).mock.calls[0][0].data as Record<string, unknown>;
    expect(data.distance).toBe(42);
    expect(data.reviewStatus).toBe("NOT_REQUIRED");
  });

  it("does not flag an offline visit inside the radius", async () => {
    arrangeSync(SHOP);

    await syncVisitLogs("u1", [offlineLog({ latitude: NEAR_SHOP.latitude, longitude: NEAR_SHOP.longitude })]);

    const data = vi.mocked(prisma.salesVisit.create).mock.calls[0][0].data as Record<string, unknown>;
    expect(data.reviewStatus).toBe("NOT_REQUIRED");
  });
});
