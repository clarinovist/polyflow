import {
    formatDistance,
    haversineDistance,
    isValidCoordinate,
} from '@/lib/utils/geo';

export const VISIT_GEOFENCE_SETTING_KEYS = {
    mode: 'sales.visitGeofenceMode',
    radiusMeters: 'sales.visitGeofenceRadiusMeters',
    maxAccuracyMeters: 'sales.visitMaxAccuracyMeters',
} as const;

export const VISIT_GEOFENCE_MODES = ['off', 'observe', 'enforce'] as const;
export type VisitGeofenceMode = (typeof VISIT_GEOFENCE_MODES)[number];

const DEFAULT_GEOFENCE_MODE: VisitGeofenceMode = 'enforce';
const DEFAULT_RADIUS_METERS = 100;
const DEFAULT_MAX_ACCURACY_METERS = 100;

export const VISIT_GPS_REQUIRED_MESSAGE =
    'Lokasi GPS wajib untuk check-in. Aktifkan GPS dan izin lokasi, lalu coba lagi.';
export const VISIT_OFFLINE_NO_GPS_MESSAGE =
    'Kunjungan offline tanpa lokasi GPS tidak bisa disinkronkan';

export interface VisitGeofenceConfig {
    mode: VisitGeofenceMode;
    radiusMeters: number;
    maxAccuracyMeters: number;
}

export type VisitLocationVerdict =
    | 'OK'
    | 'NO_CUSTOMER_POINT'
    | 'TOO_FAR'
    | 'LOW_ACCURACY';

export interface VisitLocationInput {
    lat: number;
    lng: number;
    accuracy?: number | null;
    customerLat?: number | null;
    customerLng?: number | null;
}

export interface VisitLocationEvaluation {
    distanceMeters: number | null;
    withinRadius: boolean | null;
    accuracyOk: boolean;
    verdict: VisitLocationVerdict;
}

export type RawVisitGeofenceSettings = Partial<
    Record<string, string | null | undefined>
>;

function parseMode(value: string | null | undefined): VisitGeofenceMode {
    return (
        VISIT_GEOFENCE_MODES.find((mode) => mode === value) ??
        DEFAULT_GEOFENCE_MODE
    );
}

function parsePositiveNumber(
    value: string | null | undefined,
    fallback: number,
): number {
    if (typeof value !== 'string' || value.trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Turns raw AppSetting values into a complete config; bad values fall back to defaults. */
export function resolveVisitGeofence(
    raw: RawVisitGeofenceSettings,
): VisitGeofenceConfig {
    return {
        mode: parseMode(raw[VISIT_GEOFENCE_SETTING_KEYS.mode]),
        radiusMeters: parsePositiveNumber(
            raw[VISIT_GEOFENCE_SETTING_KEYS.radiusMeters],
            DEFAULT_RADIUS_METERS,
        ),
        maxAccuracyMeters: parsePositiveNumber(
            raw[VISIT_GEOFENCE_SETTING_KEYS.maxAccuracyMeters],
            DEFAULT_MAX_ACCURACY_METERS,
        ),
    };
}

/** A real fix: finite, in range, and not the (0, 0) placeholder used for "no fix". */
export function hasUsableCoordinate(
    lat: number | null | undefined,
    lng: number | null | undefined,
): boolean {
    if (!isValidCoordinate(lat, lng)) return false;
    return !(lat === 0 && lng === 0);
}

function measureCustomerDistance(input: VisitLocationInput): number | null {
    const { customerLat, customerLng } = input;
    if (customerLat == null || customerLng == null) return null;
    if (!hasUsableCoordinate(customerLat, customerLng)) return null;
    return haversineDistance(input.lat, input.lng, customerLat, customerLng);
}

function isAccuracyAcceptable(
    accuracy: number | null | undefined,
    maxAccuracyMeters: number,
): boolean {
    // A missing reading is not evidence of poor accuracy.
    if (accuracy == null || !Number.isFinite(accuracy)) return true;
    return accuracy <= maxAccuracyMeters;
}

function pickVerdict(
    distanceMeters: number | null,
    accuracyOk: boolean,
    radiusMeters: number,
): VisitLocationVerdict {
    // Without a customer point there is nothing to measure, so the visit is allowed.
    if (distanceMeters === null) return 'NO_CUSTOMER_POINT';
    if (!accuracyOk) return 'LOW_ACCURACY';
    return distanceMeters <= radiusMeters ? 'OK' : 'TOO_FAR';
}

export function evaluateVisitLocation(
    input: VisitLocationInput,
    config: VisitGeofenceConfig,
): VisitLocationEvaluation {
    const distanceMeters = measureCustomerDistance(input);
    const accuracyOk = isAccuracyAcceptable(
        input.accuracy,
        config.maxAccuracyMeters,
    );
    return {
        distanceMeters,
        withinRadius:
            distanceMeters === null
                ? null
                : distanceMeters <= config.radiusMeters,
        accuracyOk,
        verdict: pickVerdict(distanceMeters, accuracyOk, config.radiusMeters),
    };
}

/** Only an enforced geofence rejects a live check-in. */
export function isVisitLocationBlocked(
    verdict: VisitLocationVerdict,
    mode: VisitGeofenceMode,
): boolean {
    return (
        mode === 'enforce' &&
        (verdict === 'TOO_FAR' || verdict === 'LOW_ACCURACY')
    );
}

/** Out-of-radius visits are recorded for supervisor review instead of being rejected. */
export function shouldFlagVisitForReview(
    verdict: VisitLocationVerdict,
    mode: VisitGeofenceMode,
): boolean {
    return mode !== 'off' && verdict === 'TOO_FAR';
}

/** Indonesian message for a blocked verdict (TOO_FAR or LOW_ACCURACY). */
export function buildVisitRejectionMessage(
    input: VisitLocationInput,
    evaluation: VisitLocationEvaluation,
    config: VisitGeofenceConfig,
): string {
    if (evaluation.verdict === 'LOW_ACCURACY') {
        return `Akurasi GPS ${Math.round(input.accuracy ?? 0)} m, terlalu lemah. Coba di tempat terbuka.`;
    }
    return `Anda ${formatDistance(evaluation.distanceMeters ?? 0)} dari titik toko (batas ${config.radiusMeters} m). Check-in harus di lokasi.`;
}

/** Suffix for the audit trail so reviewers can see why a visit was flagged or unmeasured. */
export function describeVisitLocationNote(
    evaluation: VisitLocationEvaluation,
): string {
    if (evaluation.verdict === 'NO_CUSTOMER_POINT') {
        return ' · tanpa titik koordinat toko';
    }
    if (evaluation.verdict === 'TOO_FAR') return ' · di luar radius';
    return '';
}
