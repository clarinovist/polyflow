const GPS_TIMEOUT_MS = 10_000;

const GEOLOCATION_PERMISSION_DENIED = 1;
const GEOLOCATION_POSITION_UNAVAILABLE = 2;
const GEOLOCATION_TIMEOUT = 3;

export interface VisitGpsFix {
    latitude: number;
    longitude: number;
    accuracy: number;
}

/** Indonesian reason for a failed GPS fix; `null` means the browser has no geolocation. */
export function describeGpsFailure(code: number | null): string {
    switch (code) {
        case null:
            return 'Browser Anda tidak mendukung GPS.';
        case GEOLOCATION_PERMISSION_DENIED:
            return 'Izin lokasi ditolak. Aktifkan izin lokasi untuk browser ini, lalu coba lagi.';
        case GEOLOCATION_POSITION_UNAVAILABLE:
            return 'Posisi GPS tidak tersedia. Pastikan GPS aktif lalu coba lagi.';
        case GEOLOCATION_TIMEOUT:
            return 'Pencarian GPS melewati batas waktu. Coba lagi di tempat terbuka.';
        default:
            return 'Gagal mengambil lokasi GPS. Coba lagi.';
    }
}

/** Resolves the first high-accuracy fix, or rejects with a user-facing reason. */
export function readVisitGpsFix(): Promise<VisitGpsFix> {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error(describeGpsFailure(null)));
            return;
        }
        navigator.geolocation.getCurrentPosition(
            ({ coords }) =>
                resolve({
                    latitude: coords.latitude,
                    longitude: coords.longitude,
                    accuracy: coords.accuracy,
                }),
            (error) => reject(new Error(describeGpsFailure(error.code))),
            { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS },
        );
    });
}
