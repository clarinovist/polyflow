import { describe, it, expect } from 'vitest';
import {
    describeGeofenceProximity,
    measureObservedDistance,
    parseGeofenceConfig,
    resolveGeofence,
    resolveGeofenceMode,
    validateLocation,
    isSelfServiceEnabled,
    getLateGraceMinutes,
    validateSelfServicePrerequisites,
} from '../attendance-location';
import { serializeGeofenceForStorage } from '../attendance-location-storage';
import type { GeofenceConfig } from '../attendance-location';

describe('parseGeofenceConfig', () => {
    it('returns null when geofence is disabled', () => {
        const result = parseGeofenceConfig({
            'attendance.geofenceEnabled': 'false',
        });
        expect(result).toBeNull();
    });

    it('returns null when latitude is missing', () => {
        const result = parseGeofenceConfig({
            'attendance.geofenceEnabled': 'true',
            'attendance.longitude': '106.0',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result).toBeNull();
    });

    it('returns null when latitude is invalid', () => {
        const result = parseGeofenceConfig({
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': 'invalid',
            'attendance.longitude': '106.0',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result).toBeNull();
    });

    it('returns null when radius is 0', () => {
        const result = parseGeofenceConfig({
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '-6.12',
            'attendance.longitude': '106.0',
            'attendance.radiusMeters': '0',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result).toBeNull();
    });

    it('returns config when all values are valid', () => {
        const result = parseGeofenceConfig({
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '-6.123456',
            'attendance.longitude': '106.123456',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result).toEqual({
            enabled: true,
            latitude: -6.123456,
            longitude: 106.123456,
            radiusMeters: 100,
            maxAccuracyMeters: 50,
        });
    });
});

describe('validateLocation', () => {
    const config = {
        enabled: true,
        latitude: -6.123456,
        longitude: 106.123456,
        radiusMeters: 100,
        maxAccuracyMeters: 50,
    };

    it('rejects invalid coordinates', () => {
        const result = validateLocation(config, {
            latitude: NaN,
            longitude: 106,
            accuracy: 10,
        });
        expect(result.withinFence).toBe(false);
        expect(result.reason).toContain('tidak valid');
    });

    it('rejects when accuracy is too poor', () => {
        const result = validateLocation(config, {
            latitude: -6.123456,
            longitude: 106.123456,
            accuracy: 100,
        });
        expect(result.withinFence).toBe(false);
        expect(result.accuracyOk).toBe(false);
        expect(result.reason).toContain('Akurasi');
    });

    it('rejects when location is outside radius', () => {
        const result = validateLocation(config, {
            latitude: -6.2,
            longitude: 106.2,
            accuracy: 10,
        });
        expect(result.withinFence).toBe(false);
        expect(result.accuracyOk).toBe(true);
        expect(result.reason).toContain('dari kantor');
    });

    it('accepts location within radius and accuracy', () => {
        const result = validateLocation(config, {
            latitude: -6.123456,
            longitude: 106.123456,
            accuracy: 10,
        });
        expect(result.withinFence).toBe(true);
        expect(result.accuracyOk).toBe(true);
        expect(result.distanceMeters).toBeLessThan(1);
        expect(result.reason).toBeUndefined();
    });

    it('accepts location slightly offset but within radius', () => {
        // ~50m offset from center
        const result = validateLocation(config, {
            latitude: -6.123,
            longitude: 106.123,
            accuracy: 20,
        });
        expect(result.withinFence).toBe(true);
    });
});

describe('isSelfServiceEnabled', () => {
    it('returns false when not set', () => {
        expect(isSelfServiceEnabled({})).toBe(false);
    });

    it('returns false when set to false', () => {
        expect(
            isSelfServiceEnabled({ 'attendance.selfServiceEnabled': 'false' }),
        ).toBe(false);
    });

    it('returns true when set to true', () => {
        expect(
            isSelfServiceEnabled({ 'attendance.selfServiceEnabled': 'true' }),
        ).toBe(true);
    });
});

describe('getLateGraceMinutes', () => {
    it('returns 0 when not set', () => {
        expect(getLateGraceMinutes({})).toBe(0);
    });

    it('returns parsed value', () => {
        expect(
            getLateGraceMinutes({ 'attendance.lateGraceMinutes': '10' }),
        ).toBe(10);
    });

    it('returns 0 for invalid value', () => {
        expect(
            getLateGraceMinutes({ 'attendance.lateGraceMinutes': 'abc' }),
        ).toBe(0);
    });
});

describe('validateSelfServicePrerequisites', () => {
    it('fails when self-service is disabled', () => {
        const result = validateSelfServicePrerequisites({
            'attendance.selfServiceEnabled': 'false',
        });
        expect(result.ready).toBe(false);
        expect(result.reason).toContain('belum diaktifkan');
    });

    it('fails when geofence config is incomplete', () => {
        const result = validateSelfServicePrerequisites({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'true',
        });
        expect(result.ready).toBe(false);
        expect(result.reason).toContain('belum lengkap');
    });

    it('succeeds when self-service is enabled and geofence is disabled', () => {
        const result = validateSelfServicePrerequisites({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'false',
        });
        expect(result.ready).toBe(true);
    });

    it('succeeds when all prerequisites are met', () => {
        const result = validateSelfServicePrerequisites({
            'attendance.selfServiceEnabled': 'true',
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '-6.12',
            'attendance.longitude': '106.12',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result.ready).toBe(true);
    });
});

describe('resolveGeofence', () => {
    it('returns disabled when geofence flag is not true', () => {
        expect(resolveGeofence({})).toEqual({ kind: 'disabled' });
        expect(
            resolveGeofence({ 'attendance.geofenceEnabled': 'false' }),
        ).toEqual({ kind: 'disabled' });
        expect(
            resolveGeofence({ 'attendance.geofenceEnabled': '' }),
        ).toEqual({ kind: 'disabled' });
    });

    it('returns invalid when latitude is missing or invalid', () => {
        const base = {
            'attendance.geofenceEnabled': 'true',
            'attendance.longitude': '106.0',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        };
        // missing latitude
        const r1 = resolveGeofence(base);
        expect(r1.kind).toBe('invalid');
        if (r1.kind === 'invalid') {
            expect(r1.reason).toContain('Koordinat');
        }

        // invalid latitude string
        const r2 = resolveGeofence({
            ...base,
            'attendance.latitude': 'invalid',
        });
        expect(r2.kind).toBe('invalid');

        // out-of-range latitude
        const r3 = resolveGeofence({
            ...base,
            'attendance.latitude': '999',
        });
        expect(r3.kind).toBe('invalid');
    });

    it('returns invalid when radius is 0 or negative', () => {
        const make = (radius: string) =>
            resolveGeofence({
                'attendance.geofenceEnabled': 'true',
                'attendance.latitude': '-6.12',
                'attendance.longitude': '106.0',
                'attendance.radiusMeters': radius,
                'attendance.maxAccuracyMeters': '50',
            });

        const r0 = make('0');
        expect(r0.kind).toBe('invalid');
        if (r0.kind === 'invalid') {
            expect(r0.reason).toContain('Radius');
        }

        const rNeg = make('-10');
        expect(rNeg.kind).toBe('invalid');

        const rNaN = make('abc');
        expect(rNaN.kind).toBe('invalid');
    });

    it('returns invalid when maxAccuracyMeters is invalid', () => {
        const make = (acc: string) =>
            resolveGeofence({
                'attendance.geofenceEnabled': 'true',
                'attendance.latitude': '-6.12',
                'attendance.longitude': '106.0',
                'attendance.radiusMeters': '100',
                'attendance.maxAccuracyMeters': acc,
            });

        const r0 = make('0');
        expect(r0.kind).toBe('invalid');
        if (r0.kind === 'invalid') {
            expect(r0.reason).toContain('akurasi');
        }

        const rNeg = make('-5');
        expect(rNeg.kind).toBe('invalid');

        const rMissing = make('');
        expect(rMissing.kind).toBe('invalid');
    });

    it('returns active with correct config when all values valid', () => {
        const result = resolveGeofence({
            'attendance.geofenceEnabled': 'true',
            'attendance.latitude': '-6.123456',
            'attendance.longitude': '106.123456',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        });
        expect(result.kind).toBe('active');
        if (result.kind === 'active') {
            expect(result.config.latitude).toBeCloseTo(-6.123456, 5);
            expect(result.config.longitude).toBeCloseTo(106.123456, 5);
            expect(result.config.radiusMeters).toBe(100);
            expect(result.config.maxAccuracyMeters).toBe(50);
            expect(result.config.enabled).toBe(true);
        }
    });
});

describe('describeGeofenceProximity', () => {
    const office: GeofenceConfig = {
        enabled: true,
        latitude: -6.2,
        longitude: 106.8,
        radiusMeters: 100,
        maxAccuracyMeters: 50,
    };

    it('returns no-geofence when config is null', () => {
        const result = describeGeofenceProximity(null, {
            latitude: -6.2,
            longitude: 106.8,
            accuracy: 10,
        });
        expect(result.kind).toBe('no-geofence');
    });

    it('returns waiting-gps when evidence is null', () => {
        const result = describeGeofenceProximity(office, null);
        expect(result.kind).toBe('waiting-gps');
    });

    it('returns waiting-gps when coordinates are invalid', () => {
        const result = describeGeofenceProximity(office, {
            latitude: NaN,
            longitude: 106.8,
            accuracy: 10,
        });
        expect(result.kind).toBe('waiting-gps');
    });

    it('returns waiting-gps when accuracy is not finite', () => {
        const result = describeGeofenceProximity(office, {
            latitude: -6.2,
            longitude: 106.8,
            accuracy: NaN,
        });
        expect(result.kind).toBe('waiting-gps');
    });

    it('returns accuracy-poor when accuracy exceeds limit', () => {
        const result = describeGeofenceProximity(office, {
            latitude: -6.2,
            longitude: 106.8,
            accuracy: 200,
        });
        expect(result.kind).toBe('accuracy-poor');
        if (result.kind === 'accuracy-poor') {
            expect(result.accuracy).toBe(200);
            expect(result.limit).toBe(50);
            expect(result.message).toContain('Akurasi GPS');
            expect(result.message).toContain('±200m');
            expect(result.message).toContain('±50m');
        }
    });

    it('returns outside when distance exceeds radius', () => {
        // ~1.5km away
        const result = describeGeofenceProximity(office, {
            latitude: -6.21,
            longitude: 106.81,
            accuracy: 10,
        });
        expect(result.kind).toBe('outside');
        if (result.kind === 'outside') {
            expect(result.distanceMeters).toBeGreaterThan(100);
            expect(result.radiusMeters).toBe(100);
            expect(result.message).toContain('di luar radius');
        }
    });

    it('returns inside when within radius and accurate', () => {
        const result = describeGeofenceProximity(office, {
            latitude: -6.2,
            longitude: 106.8,
            accuracy: 10,
        });
        expect(result.kind).toBe('inside');
        if (result.kind === 'inside') {
            expect(result.distanceMeters).toBeLessThan(1);
            expect(result.message).toContain('di dalam area absensi');
        }
    });

    it('returns inside when distance is just inside the radius (boundary)', () => {
        // Calculate point slightly inside radius: 99m north from office
        const metersPerDegreeLat = 111_000;
        const deltaLat = 99 / metersPerDegreeLat;
        const result = describeGeofenceProximity(office, {
            latitude: office.latitude + deltaLat,
            longitude: office.longitude,
            accuracy: 10,
        });
        expect(result.kind).toBe('inside');
        if (result.kind === 'inside') {
            expect(result.distanceMeters).toBeLessThanOrEqual(office.radiusMeters);
        }
    });

    it('returns outside when distance is just outside the radius (boundary)', () => {
        const metersPerDegreeLat = 111_000;
        const deltaLat = 101 / metersPerDegreeLat;
        const result = describeGeofenceProximity(office, {
            latitude: office.latitude + deltaLat,
            longitude: office.longitude,
            accuracy: 10,
        });
        expect(result.kind).toBe('outside');
        if (result.kind === 'outside') {
            expect(result.distanceMeters).toBeGreaterThan(office.radiusMeters);
        }
    });

    it('checks accuracy before distance (accuracy-poor even if also outside)', () => {
        const result = describeGeofenceProximity(office, {
            latitude: -7.0,
            longitude: 107.5,
            accuracy: 999,
        });
        expect(result.kind).toBe('accuracy-poor');
    });
});

describe('resolveGeofenceMode', () => {
    it('reads an explicit mode', () => {
        expect(
            resolveGeofenceMode({ 'attendance.geofenceMode': 'observe' }),
        ).toBe('observe');
        expect(
            resolveGeofenceMode({ 'attendance.geofenceMode': 'enforce' }),
        ).toBe('enforce');
        expect(resolveGeofenceMode({ 'attendance.geofenceMode': 'off' })).toBe(
            'off',
        );
    });

    it('normalises surrounding whitespace and case', () => {
        expect(
            resolveGeofenceMode({ 'attendance.geofenceMode': '  OBSERVE ' }),
        ).toBe('observe');
    });

    it('falls back to the legacy boolean when the mode key is absent', () => {
        expect(
            resolveGeofenceMode({ 'attendance.geofenceEnabled': 'true' }),
        ).toBe('enforce');
        expect(
            resolveGeofenceMode({ 'attendance.geofenceEnabled': 'false' }),
        ).toBe('off');
        expect(resolveGeofenceMode({})).toBe('off');
    });

    it('falls back rather than throwing on an unrecognised mode', () => {
        expect(
            resolveGeofenceMode({
                'attendance.geofenceMode': 'enfroce',
                'attendance.geofenceEnabled': 'true',
            }),
        ).toBe('enforce');
    });

    it('prefers the explicit mode over the legacy boolean', () => {
        expect(
            resolveGeofenceMode({
                'attendance.geofenceMode': 'observe',
                'attendance.geofenceEnabled': 'true',
            }),
        ).toBe('observe');
    });
});

describe('resolveGeofence (enforcement gate)', () => {
    const configured = {
        'attendance.latitude': '-6.0',
        'attendance.longitude': '106.0',
        'attendance.radiusMeters': '100',
        'attendance.maxAccuracyMeters': '50',
    };

    it('reports disabled in observe mode so nothing can be rejected', () => {
        expect(
            resolveGeofence({
                ...configured,
                'attendance.geofenceMode': 'observe',
            }),
        ).toEqual({ kind: 'disabled' });
    });

    it('stays active in enforce mode', () => {
        expect(
            resolveGeofence({
                ...configured,
                'attendance.geofenceMode': 'enforce',
            }).kind,
        ).toBe('active');
    });
});

describe('measureObservedDistance', () => {
    // Two sites ~310m apart — the geometry that caused the outage: a radius of
    // 100m cannot cover both, and enforcement was switched on before any real
    // position had ever been recorded to reveal that.
    const configured = {
        'attendance.geofenceMode': 'observe',
        'attendance.latitude': '-6.0',
        'attendance.longitude': '106.0',
        'attendance.radiusMeters': '100',
        'attendance.maxAccuracyMeters': '50',
    };

    it('measures a position far outside the radius instead of refusing it', () => {
        const distance = measureObservedDistance(configured, {
            latitude: -6.0,
            longitude: 106.0028,
            accuracy: 20,
        });
        expect(distance).toBeGreaterThan(280);
        expect(distance).toBeLessThan(340);
    });

    it('measures a position inside the radius', () => {
        const distance = measureObservedDistance(configured, {
            latitude: -6.0,
            longitude: 106.0,
            accuracy: 10,
        });
        expect(distance).toBeCloseTo(0, 5);
    });

    it('ignores the accuracy limit — poor accuracy is data, not a rejection', () => {
        const distance = measureObservedDistance(configured, {
            latitude: -6.0,
            longitude: 106.0028,
            accuracy: 5000,
        });
        expect(distance).toBeGreaterThan(280);
    });

    it('returns null without evidence', () => {
        expect(measureObservedDistance(configured, null)).toBeNull();
        expect(measureObservedDistance(configured, undefined)).toBeNull();
    });

    it('returns null on garbage coordinates', () => {
        expect(
            measureObservedDistance(configured, {
                latitude: NaN,
                longitude: NaN,
                accuracy: NaN,
            }),
        ).toBeNull();
        expect(
            measureObservedDistance(configured, {
                latitude: 91,
                longitude: 106.0,
                accuracy: 10,
            }),
        ).toBeNull();
    });

    it('returns null when the office coordinates are not configured', () => {
        expect(
            measureObservedDistance(
                { 'attendance.geofenceMode': 'observe' },
                { latitude: -6.0, longitude: 106.0, accuracy: 10 },
            ),
        ).toBeNull();
    });
});

describe('serializeGeofenceForStorage', () => {
    it('serializes coordinates to Decimal-compatible format', () => {
        const result = serializeGeofenceForStorage({
            latitude: -6.123456789,
            longitude: 106.123456789,
            accuracy: 12.345,
        });
        expect(Number(result.latitude)).toBeCloseTo(-6.123457, 5);
        expect(Number(result.longitude)).toBeCloseTo(106.123457, 5);
        expect(Number(result.accuracy)).toBeCloseTo(12.35, 1);
    });
});

describe('resolveGeofenceMode per channel (kiosk override)', () => {
    const KIOSK_KEY = 'attendance.kioskGeofenceMode';

    it.each(['off', 'observe', 'enforce'] as const)(
        'uses the kiosk override %s for the kiosk only',
        (override) => {
            for (const main of ['off', 'observe', 'enforce'] as const) {
                const settings = {
                    'attendance.geofenceMode': main,
                    [KIOSK_KEY]: override,
                };
                expect(resolveGeofenceMode(settings, 'kiosk')).toBe(override);
                expect(resolveGeofenceMode(settings, 'self')).toBe(main);
                expect(resolveGeofenceMode(settings)).toBe(main);
            }
        },
    );

    it('normalises surrounding whitespace and case of the override', () => {
        expect(
            resolveGeofenceMode(
                {
                    'attendance.geofenceMode': 'enforce',
                    [KIOSK_KEY]: '  OBSERVE ',
                },
                'kiosk',
            ),
        ).toBe('observe');
    });

    it.each([undefined, null, '', 'inherit', 'enfroce'])(
        'follows the main mode on kiosk when the override is %s',
        (override) => {
            expect(
                resolveGeofenceMode(
                    {
                        'attendance.geofenceMode': 'observe',
                        [KIOSK_KEY]: override,
                    },
                    'kiosk',
                ),
            ).toBe('observe');
        },
    );

    it('follows the legacy boolean on kiosk when neither mode key is set', () => {
        expect(
            resolveGeofenceMode(
                { 'attendance.geofenceEnabled': 'true' },
                'kiosk',
            ),
        ).toBe('enforce');
        expect(
            resolveGeofenceMode(
                { 'attendance.geofenceEnabled': 'false' },
                'kiosk',
            ),
        ).toBe('off');
    });

    it('resolves the enforcement gate per channel', () => {
        const settings = {
            'attendance.geofenceMode': 'observe',
            [KIOSK_KEY]: 'enforce',
            'attendance.latitude': '-6.0',
            'attendance.longitude': '106.0',
            'attendance.radiusMeters': '100',
            'attendance.maxAccuracyMeters': '50',
        };

        expect(resolveGeofence(settings, 'kiosk').kind).toBe('active');
        expect(resolveGeofence(settings, 'self').kind).toBe('disabled');
        expect(resolveGeofence(settings).kind).toBe('disabled');
    });
});
