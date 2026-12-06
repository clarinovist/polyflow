import { prisma } from '@/lib/core/prisma';
import { logActivity } from '@/lib/tools/audit';
import { Decimal } from '@prisma/client/runtime/library';
import {
    BusinessRuleError,
    NotFoundError,
    ValidationError,
} from '@/lib/errors/errors';
import { getInitialReviewStatus } from '@/lib/sales/route-compliance';
import {
    normalizeVisitPurpose,
    purposeBackfill,
} from '@/lib/sales/visit-purpose';
import {
    buildVisitRejectionMessage,
    describeVisitLocationNote,
    evaluateVisitLocation,
    hasUsableCoordinate,
    isVisitLocationBlocked,
    shouldFlagVisitForReview,
    VISIT_GPS_REQUIRED_MESSAGE,
    VISIT_OFFLINE_NO_GPS_MESSAGE,
    type VisitGeofenceConfig,
    type VisitLocationInput,
} from '@/services/sales/visit-geofence';
import { readVisitGeofenceConfig } from '@/services/sales/visit-geofence-settings';

type StartVisitInput = {
    userId: string;
    customerId: string;
    routePlanItemId?: string;
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    clientVisitId: string;
    isExtraCall?: boolean;
    extraReason?: string;
    purpose?: string | null;
};

type CheckOutVisitInput = {
    userId: string;
    clientVisitId: string;
    notes: string;
    photoUrl?: string;
    purpose?: string | null;
};

type SyncVisitLog = {
    clientVisitId: string;
    customerId: string;
    checkInTime: string;
    checkOutTime: string;
    durationSeconds: number;
    latitude: number;
    longitude: number;
    distance: number;
    notes: string | null;
    photoUrl: string | null;
    isExtraCall?: boolean;
    extraReason?: string;
    routePlanItemId?: string;
    purpose?: string | null;
};

type ExistingVisitSnapshot = {
    id: string;
    notes?: string | null;
    photoUrl?: string | null;
    purpose?: string | null;
    durationSeconds?: number;
    checkOutTime?: Date | null;
    reviewStatus?: string;
    routePlanItemId?: string | null;
};

type CustomerPoint = { latitude: unknown; longitude: unknown };
type VisitFix = {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
};
type SettingsDb = Parameters<typeof readVisitGeofenceConfig>[0];

/** Prisma Decimal or plain number to a coordinate; missing stays null. */
function toCoordinate(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value);
}

function buildLocationInput(
    fix: VisitFix,
    customer: CustomerPoint | null,
): VisitLocationInput {
    return {
        lat: fix.latitude,
        lng: fix.longitude,
        accuracy: fix.accuracy,
        customerLat: toCoordinate(customer?.latitude),
        customerLng: toCoordinate(customer?.longitude),
    };
}

/** Distance is stored in whole metres; an unmeasurable distance is stored as 0. */
function toStoredDistance(distanceMeters: number | null): number {
    return distanceMeters === null ? 0 : Math.round(distanceMeters);
}

function reviewStatusForLocation(
    verdict: ReturnType<typeof evaluateVisitLocation>['verdict'],
    mode: VisitGeofenceConfig['mode'],
): 'PENDING' | undefined {
    return shouldFlagVisitForReview(verdict, mode) ? 'PENDING' : undefined;
}

/**
 * Check-in location gate. A GPS fix is always required (the record needs a
 * real position); the geofence then decides whether an out-of-radius or
 * low-accuracy fix is rejected (enforce) or kept (observe, off).
 */
async function resolveStartLocation(
    db: SettingsDb,
    input: StartVisitInput,
    customer: CustomerPoint,
) {
    if (!hasUsableCoordinate(input.latitude, input.longitude)) {
        throw new ValidationError(VISIT_GPS_REQUIRED_MESSAGE);
    }
    const config = await readVisitGeofenceConfig(db);
    const locationInput = buildLocationInput(input, customer);
    const evaluation = evaluateVisitLocation(locationInput, config);
    if (isVisitLocationBlocked(evaluation.verdict, config.mode)) {
        throw new BusinessRuleError(
            buildVisitRejectionMessage(locationInput, evaluation, config),
            {
                verdict: evaluation.verdict,
                distanceMeters: evaluation.distanceMeters,
            },
            'VISIT_LOCATION_REJECTED',
        );
    }
    return {
        evaluation,
        reviewStatus: reviewStatusForLocation(evaluation.verdict, config.mode),
    };
}

/**
 * Starts a visit session. Creates the visit record server-side
 * and links it to the route plan item if provided. The distance is measured
 * here from the customer point; the client-sent value is never trusted.
 */
export async function startFieldVisit(input: StartVisitInput) {
    const {
        userId,
        customerId,
        routePlanItemId,
        clientVisitId,
        isExtraCall = false,
        extraReason,
    } = input;
    // Validate at the boundary before opening the transaction
    const purpose = normalizeVisitPurpose(input.purpose);

    return prisma.$transaction(async (tx) => {
        // Check idempotency first: a replay returns the stored visit untouched
        const existing = await tx.salesVisit.findUnique({
            where: { userId_clientVisitId: { userId, clientVisitId } },
        });

        if (existing) {
            return existing; // Already started
        }

        // Validate customer exists
        const customer = await tx.customer.findUnique({
            where: { id: customerId },
        });
        if (!customer) {
            throw new NotFoundError('Customer', customerId);
        }

        // Validate route plan item if provided
        if (routePlanItemId) {
            const routeItem = await tx.salesRoutePlanItem.findUnique({
                where: { id: routePlanItemId },
            });
            if (!routeItem) {
                throw new NotFoundError('Route Item', routePlanItemId);
            }
        }

        const { evaluation, reviewStatus } = await resolveStartLocation(
            tx,
            input,
            customer,
        );

        const now = new Date();
        // Set checkOutTime to now as placeholder; will be updated on actual checkout
        const visit = await tx.salesVisit.create({
            data: {
                customerId,
                userId,
                checkInTime: now,
                checkOutTime: now,
                durationSeconds: 0,
                latitude: new Decimal(input.latitude),
                longitude: new Decimal(input.longitude),
                distance: toStoredDistance(evaluation.distanceMeters),
                clientVisitId,
                purpose,
                routePlanItemId: routePlanItemId || undefined,
                isExtraCall,
                extraReason: isExtraCall
                    ? (extraReason as
                          | 'TOKO_BARU'
                          | 'DEKAT_RUTE'
                          | 'PERMINTAAN_DADAKAN'
                          | 'TOKO_TUTUP_GANTI')
                    : undefined,
                reviewStatus,
            },
        });

        // Update route plan item status to VISITING
        if (routePlanItemId) {
            await tx.salesRoutePlanItem.update({
                where: { id: routePlanItemId },
                data: { status: 'VISITING' },
            });
        }

        await logActivity({
            userId,
            action: 'VISIT_STARTED',
            entityType: 'SalesVisit',
            entityId: visit.id,
            details: `Check-in ke ${customer.name}${isExtraCall ? ' (Extra Call)' : ''}${describeVisitLocationNote(evaluation)}`,
        });

        return visit;
    });
}

/**
 * Checks out a visit session. Updates duration, notes, photo,
 * and marks route plan item as COMPLETED. Backfills purpose only
 * when the stored value is still empty.
 */
export async function completeFieldVisit(input: CheckOutVisitInput) {
    const { userId, clientVisitId, notes, photoUrl } = input;
    const purpose = normalizeVisitPurpose(input.purpose);

    return prisma.$transaction(async (tx) => {
        const visit = await tx.salesVisit.findUnique({
            where: { userId_clientVisitId: { userId, clientVisitId } },
            include: { routePlanItem: true },
        });

        if (!visit) {
            throw new NotFoundError('Kunjungan', clientVisitId);
        }

        const now = new Date();
        const durationSeconds = Math.floor(
            (now.getTime() - visit.checkInTime.getTime()) / 1000,
        );

        const updated = await tx.salesVisit.update({
            where: { id: visit.id },
            data: {
                checkOutTime: now,
                durationSeconds,
                notes: notes || null,
                photoUrl: photoUrl || null,
                ...purposeBackfill(visit.purpose, purpose),
            },
        });

        // Complete route plan item if linked
        if (visit.routePlanItemId && visit.routePlanItem) {
            await tx.salesRoutePlanItem.update({
                where: { id: visit.routePlanItemId },
                data: { status: 'COMPLETED' },
            });
        }

        await logActivity({
            userId,
            action: 'VISIT_COMPLETED',
            entityType: 'SalesVisit',
            entityId: visit.id,
            details: `Check-out durasi ${durationSeconds}s`,
        });

        return updated;
    });
}

/**
 * Reconciles an already-stored visit with an incoming offline log:
 * finishes an unfinished visit and backfills an empty purpose.
 * Never overwrites a stored purpose or resets the review status.
 */
async function reconcileExistingVisit(
    existing: ExistingVisitSnapshot,
    log: SyncVisitLog,
    purpose: string | null,
) {
    if (typeof prisma.salesVisit.update !== 'function') return;

    const backfill = purposeBackfill(existing.purpose, purpose);
    const isUnfinished =
        Boolean(log.checkOutTime) &&
        (existing.durationSeconds === 0 || !existing.checkOutTime) &&
        existing.reviewStatus !== 'APPROVED';

    if (!isUnfinished) {
        if (backfill.purpose) {
            await prisma.salesVisit.update({
                where: { id: existing.id },
                data: backfill,
            });
        }
        return;
    }

    await prisma.salesVisit.update({
        where: { id: existing.id },
        data: {
            checkOutTime: new Date(log.checkOutTime),
            durationSeconds: log.durationSeconds,
            notes: log.notes ?? existing.notes,
            photoUrl: log.photoUrl ?? existing.photoUrl,
            ...backfill,
        },
    });

    const routePlanItemId = existing.routePlanItemId ?? log.routePlanItemId;
    if (
        routePlanItemId &&
        typeof prisma.salesRoutePlanItem?.update === 'function'
    ) {
        await prisma.salesRoutePlanItem.update({
            where: { id: routePlanItemId },
            data: { status: 'COMPLETED' },
        });
    }
}

/**
 * Creates a visit from an offline log. Never rejects a past visit for its
 * distance: an out-of-radius visit is recorded and flagged for review. A log
 * without a real GPS fix is refused rather than given made-up coordinates.
 */
async function createSyncedVisit(
    userId: string,
    log: SyncVisitLog,
    purpose: string | null,
    config: VisitGeofenceConfig,
) {
    if (!hasUsableCoordinate(log.latitude, log.longitude)) {
        throw new ValidationError(VISIT_OFFLINE_NO_GPS_MESSAGE);
    }
    const customer = await prisma.customer.findUnique({
        where: { id: log.customerId },
        select: { latitude: true, longitude: true },
    });
    const evaluation = evaluateVisitLocation(
        buildLocationInput(log, customer),
        config,
    );
    const initialReviewStatus = getInitialReviewStatus({
        isExtraCall: log.isExtraCall ?? false,
        extraReason: log.extraReason,
    });

    const visit = await prisma.salesVisit.create({
        data: {
            customerId: log.customerId,
            userId,
            checkInTime: new Date(log.checkInTime),
            checkOutTime: new Date(log.checkOutTime),
            durationSeconds: log.durationSeconds,
            latitude: new Decimal(log.latitude),
            longitude: new Decimal(log.longitude),
            // Without a customer point the client's own distance is kept, as before.
            distance:
                evaluation.distanceMeters === null
                    ? log.distance
                    : toStoredDistance(evaluation.distanceMeters),
            notes: log.notes,
            photoUrl: log.photoUrl,
            purpose,
            clientVisitId: log.clientVisitId,
            isExtraCall: log.isExtraCall ?? false,
            extraReason: log.extraReason
                ? (log.extraReason as
                      | 'TOKO_BARU'
                      | 'DEKAT_RUTE'
                      | 'PERMINTAAN_DADAKAN'
                      | 'TOKO_TUTUP_GANTI')
                : undefined,
            routePlanItemId: log.routePlanItemId || undefined,
            reviewStatus:
                reviewStatusForLocation(evaluation.verdict, config.mode) ??
                initialReviewStatus,
        },
    });

    // Complete route item if linked
    if (log.routePlanItemId) {
        await prisma.salesRoutePlanItem.update({
            where: { id: log.routePlanItemId },
            data: { status: 'COMPLETED' },
        });
    }

    await logActivity({
        userId,
        action: 'VISIT_SYNCED',
        entityType: 'SalesVisit',
        entityId: visit.id,
        details: `Kunjungan sync dari offline (${log.durationSeconds}s)${describeVisitLocationNote(evaluation)}`,
    });

    return visit;
}

/**
 * Syncs offline visit logs with idempotency.
 * Returns the result for each client visit.
 */
export async function syncVisitLogs(userId: string, logs: SyncVisitLog[]) {
    const results: {
        clientVisitId: string;
        success: boolean;
        visitId?: string;
        error?: string;
    }[] = [];
    const config = await readVisitGeofenceConfig(prisma);

    for (const log of logs) {
        try {
            const purpose = normalizeVisitPurpose(log.purpose);

            // Check idempotency
            const existing = await prisma.salesVisit.findUnique({
                where: {
                    userId_clientVisitId: {
                        userId,
                        clientVisitId: log.clientVisitId,
                    },
                },
            });

            if (existing) {
                await reconcileExistingVisit(existing, log, purpose);
                results.push({
                    clientVisitId: log.clientVisitId,
                    success: true,
                    visitId: existing.id,
                });
                continue;
            }

            const visit = await createSyncedVisit(userId, log, purpose, config);
            results.push({
                clientVisitId: log.clientVisitId,
                success: true,
                visitId: visit.id,
            });
        } catch (error) {
            results.push({
                clientVisitId: log.clientVisitId,
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            });
        }
    }

    return results;
}
