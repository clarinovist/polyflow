import { describe, it, expect } from "vitest";
import {
  VISIT_GEOFENCE_SETTING_KEYS,
  buildVisitRejectionMessage,
  describeVisitLocationNote,
  evaluateVisitLocation,
  hasUsableCoordinate,
  isVisitLocationBlocked,
  resolveVisitGeofence,
  shouldFlagVisitForReview,
} from "../visit-geofence";

const SHOP = { customerLat: -6.2, customerLng: 106.8 };
const CONFIG = { mode: "enforce" as const, radiusMeters: 100, maxAccuracyMeters: 100 };

describe("resolveVisitGeofence", () => {
  it("falls back to enforce, 100 m radius and 100 m accuracy when settings are missing", () => {
    expect(resolveVisitGeofence({})).toEqual({ mode: "enforce", radiusMeters: 100, maxAccuracyMeters: 100 });
  });

  it("reads stored mode and numeric limits", () => {
    expect(
      resolveVisitGeofence({
        [VISIT_GEOFENCE_SETTING_KEYS.mode]: "observe",
        [VISIT_GEOFENCE_SETTING_KEYS.radiusMeters]: "250",
        [VISIT_GEOFENCE_SETTING_KEYS.maxAccuracyMeters]: "40",
      }),
    ).toEqual({ mode: "observe", radiusMeters: 250, maxAccuracyMeters: 40 });
  });

  it("ignores unknown mode and non-positive or non-numeric limits", () => {
    expect(
      resolveVisitGeofence({
        [VISIT_GEOFENCE_SETTING_KEYS.mode]: "maybe",
        [VISIT_GEOFENCE_SETTING_KEYS.radiusMeters]: "-5",
        [VISIT_GEOFENCE_SETTING_KEYS.maxAccuracyMeters]: "abc",
      }),
    ).toEqual({ mode: "enforce", radiusMeters: 100, maxAccuracyMeters: 100 });
  });
});

describe("hasUsableCoordinate", () => {
  it("accepts a real coordinate pair", () => {
    expect(hasUsableCoordinate(-6.2, 106.8)).toBe(true);
  });

  it("rejects missing, out-of-range and NaN values", () => {
    expect(hasUsableCoordinate(null, 106.8)).toBe(false);
    expect(hasUsableCoordinate(-6.2, undefined)).toBe(false);
    expect(hasUsableCoordinate(91, 106.8)).toBe(false);
    expect(hasUsableCoordinate(Number.NaN, 106.8)).toBe(false);
  });

  it("treats (0, 0) as no fix, not as a location", () => {
    expect(hasUsableCoordinate(0, 0)).toBe(false);
  });
});

describe("evaluateVisitLocation", () => {
  it("returns OK when the visitor stands within the radius with good accuracy", () => {
    const result = evaluateVisitLocation({ lat: -6.2001, lng: 106.8, accuracy: 20, ...SHOP }, CONFIG);
    expect(result.verdict).toBe("OK");
    expect(result.withinRadius).toBe(true);
    expect(result.accuracyOk).toBe(true);
    expect(result.distanceMeters).not.toBeNull();
    expect(result.distanceMeters!).toBeLessThanOrEqual(100);
  });

  it("returns TOO_FAR when the visitor is beyond the radius", () => {
    const result = evaluateVisitLocation({ lat: -6.21, lng: 106.8, accuracy: 10, ...SHOP }, CONFIG);
    expect(result.verdict).toBe("TOO_FAR");
    expect(result.withinRadius).toBe(false);
    expect(result.distanceMeters!).toBeGreaterThan(100);
  });

  it("returns NO_CUSTOMER_POINT when the customer has no coordinates", () => {
    const result = evaluateVisitLocation({ lat: -6.21, lng: 106.8, accuracy: 10, customerLat: null, customerLng: null }, CONFIG);
    expect(result.verdict).toBe("NO_CUSTOMER_POINT");
    expect(result.distanceMeters).toBeNull();
    expect(result.withinRadius).toBeNull();
  });

  it("treats a (0, 0) customer point as no customer point", () => {
    const result = evaluateVisitLocation({ lat: -6.2, lng: 106.8, customerLat: 0, customerLng: 0 }, CONFIG);
    expect(result.verdict).toBe("NO_CUSTOMER_POINT");
  });

  it("returns LOW_ACCURACY when the GPS reading is worse than the limit", () => {
    const result = evaluateVisitLocation({ lat: -6.2, lng: 106.8, accuracy: 150, ...SHOP }, CONFIG);
    expect(result.verdict).toBe("LOW_ACCURACY");
    expect(result.accuracyOk).toBe(false);
  });

  it("does not count a missing accuracy reading as low accuracy", () => {
    const result = evaluateVisitLocation({ lat: -6.2, lng: 106.8, ...SHOP }, CONFIG);
    expect(result.accuracyOk).toBe(true);
    expect(result.verdict).toBe("OK");
  });

  it("does not check accuracy when there is no customer point", () => {
    const result = evaluateVisitLocation({ lat: -6.2, lng: 106.8, accuracy: 999, customerLat: null, customerLng: null }, CONFIG);
    expect(result.verdict).toBe("NO_CUSTOMER_POINT");
  });
});

describe("isVisitLocationBlocked and shouldFlagVisitForReview", () => {
  it("blocks TOO_FAR and LOW_ACCURACY only in enforce mode", () => {
    expect(isVisitLocationBlocked("TOO_FAR", "enforce")).toBe(true);
    expect(isVisitLocationBlocked("LOW_ACCURACY", "enforce")).toBe(true);
    expect(isVisitLocationBlocked("TOO_FAR", "observe")).toBe(false);
    expect(isVisitLocationBlocked("TOO_FAR", "off")).toBe(false);
  });

  it("never blocks NO_CUSTOMER_POINT or OK", () => {
    expect(isVisitLocationBlocked("NO_CUSTOMER_POINT", "enforce")).toBe(false);
    expect(isVisitLocationBlocked("OK", "enforce")).toBe(false);
  });

  it("flags TOO_FAR for review in observe and enforce, not when off", () => {
    expect(shouldFlagVisitForReview("TOO_FAR", "observe")).toBe(true);
    expect(shouldFlagVisitForReview("TOO_FAR", "enforce")).toBe(true);
    expect(shouldFlagVisitForReview("TOO_FAR", "off")).toBe(false);
    expect(shouldFlagVisitForReview("NO_CUSTOMER_POINT", "enforce")).toBe(false);
  });
});

describe("buildVisitRejectionMessage", () => {
  it("names the distance and radius for TOO_FAR", () => {
    const input = { lat: -6.21, lng: 106.8, accuracy: 10, ...SHOP };
    const evaluation = evaluateVisitLocation(input, CONFIG);
    expect(buildVisitRejectionMessage(input, evaluation, CONFIG)).toMatch(
      /^Anda .+ dari titik toko \(batas 100 m\)\. Check-in harus di lokasi\.$/,
    );
  });

  it("names the accuracy for LOW_ACCURACY", () => {
    const input = { lat: -6.2, lng: 106.8, accuracy: 150, ...SHOP };
    const evaluation = evaluateVisitLocation(input, CONFIG);
    expect(buildVisitRejectionMessage(input, evaluation, CONFIG)).toBe(
      "Akurasi GPS 150 m, terlalu lemah. Coba di tempat terbuka.",
    );
  });
});

describe("describeVisitLocationNote", () => {
  it("marks visits whose customer has no coordinates", () => {
    const evaluation = evaluateVisitLocation({ lat: -6.2, lng: 106.8, customerLat: null, customerLng: null }, CONFIG);
    expect(describeVisitLocationNote(evaluation)).toBe(" · tanpa titik koordinat toko");
  });

  it("marks visits outside the radius", () => {
    const evaluation = evaluateVisitLocation({ lat: -6.21, lng: 106.8, ...SHOP }, CONFIG);
    expect(describeVisitLocationNote(evaluation)).toBe(" · di luar radius");
  });

  it("adds nothing for a clean visit", () => {
    const evaluation = evaluateVisitLocation({ lat: -6.2, lng: 106.8, ...SHOP }, CONFIG);
    expect(describeVisitLocationNote(evaluation)).toBe("");
  });
});
