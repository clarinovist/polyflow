import { describe, it, expect, vi, afterEach } from "vitest";
import { describeGpsFailure, readVisitGpsFix } from "../visit-checkin-gps";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("describeGpsFailure", () => {
  it("explains a denied location permission", () => {
    expect(describeGpsFailure(1)).toBe("Izin lokasi ditolak. Aktifkan izin lokasi untuk browser ini, lalu coba lagi.");
  });

  it("explains an unavailable GPS position", () => {
    expect(describeGpsFailure(2)).toBe("Posisi GPS tidak tersedia. Pastikan GPS aktif lalu coba lagi.");
  });

  it("explains a GPS timeout", () => {
    expect(describeGpsFailure(3)).toBe("Pencarian GPS melewati batas waktu. Coba lagi di tempat terbuka.");
  });

  it("explains a browser without geolocation", () => {
    expect(describeGpsFailure(null)).toBe("Browser Anda tidak mendukung GPS.");
  });

  it("falls back to a generic message for an unknown error code", () => {
    expect(describeGpsFailure(99)).toBe("Gagal mengambil lokasi GPS. Coba lagi.");
  });
});

describe("readVisitGpsFix", () => {
  it("resolves the coordinates and accuracy of the first fix", async () => {
    // Arrange
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: vi.fn((success) =>
          success({ coords: { latitude: -6.2, longitude: 106.8, accuracy: 12 } }),
        ),
      },
    });

    // Act + Assert
    await expect(readVisitGpsFix()).resolves.toEqual({ latitude: -6.2, longitude: 106.8, accuracy: 12 });
  });

  it("requests a high-accuracy fix with a bounded timeout", async () => {
    const getCurrentPosition = vi.fn((success) =>
      success({ coords: { latitude: -6.2, longitude: 106.8, accuracy: 5 } }),
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

    await readVisitGpsFix();

    expect(getCurrentPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
      enableHighAccuracy: true,
      timeout: 10000,
    });
  });

  it("rejects with the permission message when the user denies location", async () => {
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: vi.fn((_success, failure) => failure({ code: 1 })),
      },
    });

    await expect(readVisitGpsFix()).rejects.toThrow("Izin lokasi ditolak");
  });

  it("rejects when the browser has no geolocation API", async () => {
    vi.stubGlobal("navigator", {});

    await expect(readVisitGpsFix()).rejects.toThrow("Browser Anda tidak mendukung GPS.");
  });
});
