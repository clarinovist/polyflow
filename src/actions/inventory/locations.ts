'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma } from '@/lib/core/prisma';
import {
    safeAction,
    ExternalServiceError,
    ValidationError,
} from '@/lib/errors/errors';
import { logger } from '@/lib/config/logger';
import {
    createLocationSchema,
    CreateLocationValues,
    updateLocationSchema,
    UpdateLocationValues,
} from '@/lib/schemas/inventory';
import { requireAuth } from '@/lib/tools/auth-checks';
import { assertHasAnyRole, STOCK_OPERATOR_ROLES } from '@/lib/auth/role-guards';

async function requireStockOperator() {
    const session = await requireAuth();
    assertHasAnyRole(
        session.user,
        STOCK_OPERATOR_ROLES,
        'Hanya admin, gudang, produksi, atau PPIC yang dapat mengubah lokasi.',
    );
    return session;
}

export const getLocations = withTenant(async function getLocations() {
    return safeAction(async () => {
        await requireAuth();
        try {
            const locations = await prisma.location.findMany({
                orderBy: { name: 'asc' },
            });
            return locations;
        } catch (error) {
            logger.error('Failed to fetch locations', {
                error,
                module: 'LocationsActions',
            });
            throw new ExternalServiceError(
                'Failed to fetch locations. Please try again later.',
                'Database',
            );
        }
    });
});

export const getCustomerOwnedLocations = withTenant(
    async function getCustomerOwnedLocations() {
        return safeAction(async () => {
            await requireAuth();
            try {
                const locations = await prisma.location.findMany({
                    where: { locationType: 'CUSTOMER_OWNED' },
                    orderBy: { name: 'asc' },
                });
                return locations;
            } catch (error) {
                logger.error('Failed to fetch customer-owned locations', {
                    error,
                    module: 'LocationsActions',
                });
                throw new ExternalServiceError(
                    'Failed to fetch locations. Please try again later.',
                    'Database',
                );
            }
        });
    },
);

export const createLocation = withTenant(async function createLocation(
    data: CreateLocationValues,
) {
    return safeAction(async () => {
        await requireStockOperator();
        try {
            const parsed = createLocationSchema.safeParse(data);
            if (!parsed.success) {
                throw new ValidationError(
                    'Invalid location data',
                    parsed.error.flatten().fieldErrors as Record<
                        string,
                        unknown
                    >,
                );
            }

            const { name, slug, description, locationType, locationPurpose } =
                parsed.data;

            // Simple slug generation if not provided
            const finalSlug =
                slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '_');

            // Check if slug exists
            const existing = await prisma.location.findUnique({
                where: { slug: finalSlug },
            });
            if (existing) {
                throw new ValidationError(
                    'A location with a similar name or slug already exists',
                    undefined,
                );
            }

            const location = await prisma.location.create({
                data: {
                    name,
                    slug: finalSlug,
                    description,
                    locationType,
                    locationPurpose,
                },
            });

            return location;
        } catch (error) {
            if (error instanceof ValidationError) throw error;
            logger.error('Failed to create location', {
                error,
                module: 'LocationsActions',
            });
            throw new ExternalServiceError(
                'Failed to create location',
                'Database',
            );
        }
    });
});

export const updateLocation = withTenant(async function updateLocation(
    id: string,
    data: UpdateLocationValues,
) {
    return safeAction(async () => {
        await requireStockOperator();
        try {
            const parsed = updateLocationSchema.safeParse(data);
            if (!parsed.success) {
                throw new ValidationError(
                    'Invalid location data',
                    parsed.error.flatten().fieldErrors as Record<
                        string,
                        unknown
                    >,
                );
            }

            const { name, slug, description, locationType, locationPurpose } =
                parsed.data;

            // Simple slug generation if not provided
            const finalSlug =
                slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '_');

            // Check if slug exists but is not this location
            const existing = await prisma.location.findUnique({
                where: { slug: finalSlug },
            });
            if (existing && existing.id !== id) {
                throw new ValidationError(
                    'A location with a similar name or slug already exists',
                    undefined,
                );
            }

            const location = await prisma.location.update({
                where: { id },
                data: {
                    name,
                    slug: finalSlug,
                    description,
                    locationType,
                    locationPurpose,
                },
            });

            return location;
        } catch (error) {
            if (error instanceof ValidationError) throw error;
            logger.error('Failed to update location', {
                error,
                module: 'LocationsActions',
            });
            throw new ExternalServiceError(
                'Failed to update location',
                'Database',
            );
        }
    });
});