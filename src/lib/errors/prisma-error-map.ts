'use strict';

/**
 * Prisma Error → ApplicationError mapper
 *
 * Maps known PrismaClientKnownRequestError codes to user-friendly
 * ApplicationError subclasses with Bahasa Indonesia messages.
 *
 * Unknown Prisma codes return null — safeAction keeps INTERNAL_ERROR.
 */

import { Prisma } from '@prisma/client';
import {
    ApplicationError,
    ConflictError,
    ValidationError,
    ExternalServiceError,
    BusinessRuleError,
    InsufficientStockError,
} from './errors';
import { ErrorCatalog } from './error-catalog';

/**
 * Human-readable labels for common Prisma meta.target / column names.
 * Not exhaustive — extend as high-traffic fields are identified.
 */
const FIELD_LABELS: Record<string, string> = {
    email: 'email',
    code: 'kode',
    sku: 'SKU',
    voucherNumber: 'nomor voucher',
    entryNumber: 'nomor entri',
    name: 'nama',
    phone: 'telepon',
    number: 'nomor',
    assetCode: 'kode aset',
};

/**
 * Normalize Prisma meta.target to a string array.
 * Prisma sometimes returns a single string, sometimes an array.
 */
function normalizeTarget(target: unknown): string[] {
    if (Array.isArray(target)) {
        return target.filter((t): t is string => typeof t === 'string');
    }
    if (typeof target === 'string') {
        return [target];
    }
    return [];
}

/** Postgres SQLSTATE for check_violation. */
const CHECK_VIOLATION_SQLSTATE = '23514';
const CHECK_CONSTRAINT_PATTERN = /violates check constraint \\?"([^"\\]+)\\?"/;
const CHECK_SQLSTATE_PATTERN = /code: \\?"23514\\?"/;

/**
 * User-facing messages for named database CHECK constraints. Services should
 * reject earlier with a specific message; this is the safety net so a DB-level
 * rejection never surfaces as "kesalahan yang tidak terduga".
 */
const CHECK_CONSTRAINT_MESSAGES: Record<string, string> = {
    chk_inventory_no_negative_mixing:
        'Stok di Mixing Area tidak cukup untuk transaksi ini. Kemungkinan hasil mixing sudah terpakai oleh produksi lain. Periksa stok Mixing Area, atau hubungi admin untuk koreksi stok.',
};

const GENERIC_CHECK_MESSAGE =
    'Transaksi ditolak karena melanggar aturan data sistem. Periksa kembali isian, atau hubungi admin bila terus berulang.';

/**
 * Prisma surfaces CHECK violations either as PrismaClientUnknownRequestError
 * (ORM queries) or as P2010 (raw queries). Both carry the Postgres text.
 */
function mapCheckConstraintError(error: unknown): ApplicationError | null {
    const isPrismaError =
        error instanceof Prisma.PrismaClientUnknownRequestError ||
        error instanceof Prisma.PrismaClientKnownRequestError;
    if (!isPrismaError) return null;

    const message = error.message;
    const constraint = message.match(CHECK_CONSTRAINT_PATTERN)?.[1];
    if (!constraint && !CHECK_SQLSTATE_PATTERN.test(message)) return null;
    if (!constraint) {
        return new BusinessRuleError(GENERIC_CHECK_MESSAGE, {
            sqlState: CHECK_VIOLATION_SQLSTATE,
        });
    }

    const details = { sqlState: CHECK_VIOLATION_SQLSTATE, constraint };
    if (constraint === 'chk_inventory_no_negative_mixing') {
        return new InsufficientStockError(
            CHECK_CONSTRAINT_MESSAGES[constraint],
            details,
        );
    }
    return new BusinessRuleError(
        CHECK_CONSTRAINT_MESSAGES[constraint] ?? GENERIC_CHECK_MESSAGE,
        details,
    );
}

/**
 * Map a known Prisma error code to an ApplicationError.
 * Returns null for unknown codes — caller should fall through to generic handling.
 */
export function mapPrismaError(error: unknown): ApplicationError | null {
    const checkViolation = mapCheckConstraintError(error);
    if (checkViolation) return checkViolation;

    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
        return null;
    }

    switch (error.code) {
        case 'P2002': {
            // Unique constraint violation
            const target = normalizeTarget(error.meta?.target);
            const labels = target.map((t) => FIELD_LABELS[t] ?? t).join(', ');
            return new ConflictError(
                labels
                    ? `Data dengan ${labels} yang sama sudah ada. Gunakan nilai lain.`
                    : ErrorCatalog.DUPLICATE_ENTRY,
                { prismaCode: 'P2002', target },
            );
        }

        case 'P2025': {
            // Record required not found (update/delete race)
            return new ApplicationError(
                ErrorCatalog.NOT_FOUND,
                'NOT_FOUND',
                404,
            );
        }

        case 'P2000': {
            // Value too long for column
            const column = error.meta?.column_name;
            return new ValidationError(
                typeof column === 'string' && column.length > 0
                    ? `Teks terlalu panjang pada field "${column}". Perpendek input lalu coba lagi.`
                    : ErrorCatalog.VALUE_TOO_LONG,
                {
                    prismaCode: 'P2000',
                    column: typeof column === 'string' ? column : undefined,
                },
            );
        }

        case 'P2011': {
            // Null constraint violation
            const constraint = error.meta?.constraint;
            return new ValidationError(ErrorCatalog.NULL_CONSTRAINT, {
                prismaCode: 'P2011',
                constraint: constraint as string | undefined,
            });
        }

        case 'P2024': {
            // Connection pool timeout
            return new ExternalServiceError(
                ErrorCatalog.DB_TIMEOUT,
                'database',
                { prismaCode: 'P2024' },
            );
        }

        case 'P2003': {
            // Foreign key constraint
            const field = error.meta?.field_name;
            return new BusinessRuleError(ErrorCatalog.FOREIGN_KEY, {
                prismaCode: 'P2003',
                field: field as string | undefined,
            });
        }

        default:
            // Unknown Prisma code — let caller handle as generic
            return null;
    }
}
