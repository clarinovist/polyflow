/**
 * Pendaftaran foto wajah oleh HRD: analisis -> R2 -> transaksi (baris + audit).
 * Foto HRD menjadi acuan utama; referensi selfie yang tidak cocok dibuang. Foto
 * yang ditolak tidak pernah disimpan. Log hanya nama/kode galat: tanpa nama
 * karyawan, URL foto, embedding, atau pesan Prisma.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { logger } from '@/lib/config/logger';
import type { FaceReading } from '@/lib/face/browser/face-engine';
import { isAcceptedByHrdReferences } from '@/lib/face/consistency';
import { FACE_MODEL_VERSION } from '@/lib/face/constants';
import {
    findBlockReason,
    findOwnMismatchReasons,
    findSimilarOtherReason,
    splitBySource,
} from '@/lib/face/enrollment-decision';
import type {
    FaceConfirmationReason,
    FaceEnrollmentEmployee,
    FaceEnrollmentResult,
    FacePhotoContentType,
} from '@/lib/face/enrollment-types';
import { invalidateCachedGallery } from '@/lib/face/gallery-cache';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { buildFacePhotoKey, contentFingerprint } from '@/lib/storage/r2';
import { logActivity } from '@/lib/tools/audit';
import {
    describeFaceError,
    type FaceJobContext,
} from './server-face-reference-service';

const MODULE = 'FaceEnrollment';
const PHOTO_URL_PREFIX = '/api/images/';
const DELETE_FAILED_MESSAGE = 'Gagal menghapus foto wajah. Coba lagi.';
const EXTENSION_BY_TYPE = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
} as const;

/** Berkas tidak bisa di-decode sebagai gambar (beda dengan mesin wajah gagal). */
export class UnreadableFaceImageError extends Error {
    constructor() {
        super('Foto tidak dapat dibaca');
        this.name = 'UnreadableFaceImageError';
    }
}

export interface FaceEnrollmentDeps {
    /** Foto unggahan tidak dicerminkan. null = tidak ada wajah. */
    analyze(bytes: Uint8Array): Promise<FaceReading | null>;
    upload(key: string, bytes: Buffer, contentType: string): Promise<string>;
    /** Hapus objek foto wajah milik tenant. */
    remove(key: string, tenantPrefix: string): Promise<void>;
}

export interface EnrollFaceParams {
    employeeId: string;
    /** Isi berkas yang jenisnya sudah diverifikasi pemanggil. */
    bytes: Buffer;
    contentType: FacePhotoContentType;
    userId: string;
    /** HRD sudah membaca alasan NEEDS_CONFIRMATION dan tetap menyimpan. */
    confirm: boolean;
}

type ReferenceReader = Pick<PrismaClient, 'employeeFaceEmbedding'>;

function loadEmployeeReferences(db: ReferenceReader, employeeId: string) {
    return db.employeeFaceEmbedding.findMany({
        where: { employeeId, modelVersion: FACE_MODEL_VERSION },
        select: {
            id: true,
            source: true,
            sourcePhotoUrl: true,
            embedding: true,
        },
    });
}

async function assertActiveEmployee(
    db: PrismaClient,
    employeeId: string,
): Promise<void> {
    const employee = await db.employee.findFirst({
        where: { id: employeeId, status: 'ACTIVE' },
        select: { id: true },
    });
    if (!employee) throw new NotFoundError('Karyawan aktif');
}

type Reading =
    | { reading: FaceReading }
    | { status: 'NO_FACE' | 'MULTIPLE_FACES' | 'UNREADABLE' };

async function readSingleFace(
    deps: FaceEnrollmentDeps,
    bytes: Buffer,
): Promise<Reading> {
    try {
        const reading = await deps.analyze(bytes);
        if (!reading) return { status: 'NO_FACE' };
        if (reading.faceCount !== 1) return { status: 'MULTIPLE_FACES' };
        return { reading };
    } catch (error) {
        if (error instanceof UnreadableFaceImageError) {
            return { status: 'UNREADABLE' };
        }
        throw error;
    }
}

async function findConfirmationReasons(
    db: PrismaClient,
    employeeId: string,
    embedding: readonly number[],
): Promise<FaceConfirmationReason[]> {
    const rows = await db.employeeFaceEmbedding.findMany({
        where: {
            modelVersion: FACE_MODEL_VERSION,
            employee: { status: 'ACTIVE' },
        },
        select: {
            employeeId: true,
            source: true,
            sourcePhotoUrl: true,
            embedding: true,
            employee: { select: { name: true, code: true } },
        },
    });
    const gallery = rows.map((row) => ({
        employeeId: row.employeeId,
        name: row.employee.name,
        code: row.employee.code,
        embedding: row.embedding,
    }));
    const similar = findSimilarOtherReason(embedding, employeeId, gallery);
    const own = await loadEmployeeReferences(db, employeeId);
    return [
        ...findOwnMismatchReasons(embedding, own),
        ...(similar ? [similar] : []),
    ];
}

/** Kunci baris karyawan supaya unggahan bersamaan bergiliran. */
async function lockActiveEmployee(
    tx: Prisma.TransactionClient,
    employeeId: string,
): Promise<void> {
    const rows = await tx.$queryRaw<
        Array<{ status: string }>
    >`SELECT status FROM "Employee" WHERE id = ${employeeId} FOR UPDATE`;
    if (rows[0]?.status !== 'ACTIVE') {
        throw new NotFoundError('Karyawan aktif');
    }
}

/** Buang referensi selfie yang tidak cocok dengan foto HRD mana pun. */
async function removeUnmatchedSelfies(
    tx: Prisma.TransactionClient,
    rows: Awaited<ReturnType<typeof loadEmployeeReferences>>,
    hrdEmbeddings: readonly number[][],
): Promise<number> {
    const ids = rows
        .filter((row) => row.source === 'ATTENDANCE')
        .filter(
            (row) => !isAcceptedByHrdReferences(row.embedding, hrdEmbeddings),
        )
        .map((row) => row.id);
    if (ids.length === 0) return 0;
    await tx.employeeFaceEmbedding.deleteMany({ where: { id: { in: ids } } });
    return ids.length;
}

interface PreparedPhoto {
    params: EnrollFaceParams;
    reading: FaceReading;
    photoUrl: string;
    fingerprint: string;
    reasons: readonly FaceConfirmationReason[];
}

/** Periksa ulang di bawah kunci, lalu simpan baris, saring selfie, dan audit. */
async function saveInTx(
    tx: Prisma.TransactionClient,
    { params, reading, photoUrl, fingerprint, reasons }: PreparedPhoto,
): Promise<FaceEnrollmentResult> {
    const { employeeId, userId, confirm } = params;
    await lockActiveEmployee(tx, employeeId);
    const rows = await loadEmployeeReferences(tx, employeeId);
    const blocked = findBlockReason(rows, fingerprint);
    if (blocked) return { status: blocked };
    const changed = findOwnMismatchReasons(reading.embedding, rows);
    if (!confirm && changed.length > 0) {
        return { status: 'NEEDS_CONFIRMATION', reasons: changed };
    }
    const created = await tx.employeeFaceEmbedding.create({
        data: {
            employeeId,
            embedding: reading.embedding,
            sourcePhotoUrl: photoUrl,
            modelVersion: FACE_MODEL_VERSION,
            quality: reading.quality,
            source: 'HRD_UPLOAD',
        },
        select: { id: true },
    });
    const removed = await removeUnmatchedSelfies(tx, rows, [
        ...splitBySource(rows).hrd,
        reading.embedding,
    ]);
    await logActivity({
        tx,
        userId,
        action: 'ENROLL_FACE_PHOTO',
        entityType: 'Employee',
        entityId: employeeId,
        details: `Foto wajah HRD ditambahkan; ${removed} referensi selfie dibuang`,
        changes: {
            faceReferenceId: created.id,
            removedSelfieReferences: removed,
            confirmedReasons: reasons.map((reason) => reason.code),
        },
    });
    return { status: 'SAVED', removedSelfieReferences: removed };
}

/** Pembersihan R2 tidak boleh menutupi hasil atau galat aslinya. */
async function removeQuietly(
    deps: FaceEnrollmentDeps,
    key: string,
    tenantPrefix: string,
): Promise<void> {
    try {
        await deps.remove(key, tenantPrefix);
    } catch (error) {
        logger.warn('Face photo cleanup failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
    }
}

async function storeAndSave(
    deps: FaceEnrollmentDeps,
    ctx: FaceJobContext,
    prepared: Omit<PreparedPhoto, 'photoUrl'>,
): Promise<FaceEnrollmentResult> {
    const { params, fingerprint } = prepared;
    const key = buildFacePhotoKey(
        ctx.tenantPrefix,
        params.employeeId,
        fingerprint,
        EXTENSION_BY_TYPE[params.contentType],
    );
    const photoUrl = await deps.upload(key, params.bytes, params.contentType);
    let result: FaceEnrollmentResult;
    try {
        result = await ctx.db.$transaction((tx) =>
            saveInTx(tx, { ...prepared, photoUrl }),
        );
    } catch (error) {
        await removeQuietly(deps, key, ctx.tenantPrefix);
        throw error;
    }
    if (result.status !== 'SAVED') {
        await removeQuietly(deps, key, ctx.tenantPrefix);
        return result;
    }
    invalidateCachedGallery(ctx.tenantKey);
    return result;
}

export async function enrollFacePhoto(
    deps: FaceEnrollmentDeps,
    ctx: FaceJobContext,
    params: EnrollFaceParams,
): Promise<FaceEnrollmentResult> {
    const { employeeId, bytes, confirm } = params;
    await assertActiveEmployee(ctx.db, employeeId);
    const fingerprint = contentFingerprint(bytes);
    const existing = await loadEmployeeReferences(ctx.db, employeeId);
    const blocked = findBlockReason(existing, fingerprint);
    if (blocked) return { status: blocked };

    const face = await readSingleFace(deps, bytes);
    if (!('reading' in face)) return face;
    const reasons = await findConfirmationReasons(
        ctx.db,
        employeeId,
        face.reading.embedding,
    );
    if (!confirm && reasons.length > 0) {
        return { status: 'NEEDS_CONFIRMATION', reasons };
    }
    return storeAndSave(deps, ctx, {
        params,
        reading: face.reading,
        fingerprint,
        reasons,
    });
}

/** R2 dulu (idempoten), baru baris + audit; gagal R2 berarti baris tetap ada. */
export async function deleteHrdFacePhoto(
    deps: FaceEnrollmentDeps,
    ctx: FaceJobContext,
    { photoId, userId }: { photoId: string; userId: string },
): Promise<void> {
    const where = { id: photoId, source: 'HRD_UPLOAD' as const };
    const photo = await ctx.db.employeeFaceEmbedding.findFirst({
        where,
        select: { employeeId: true, sourcePhotoUrl: true },
    });
    if (!photo) throw new NotFoundError('Foto wajah');
    try {
        const key = photo.sourcePhotoUrl.slice(PHOTO_URL_PREFIX.length);
        await deps.remove(key, ctx.tenantPrefix);
        await ctx.db.$transaction(async (tx) => {
            const { count } = await tx.employeeFaceEmbedding.deleteMany({
                where,
            });
            if (count === 0) return;
            await logActivity({
                tx,
                userId,
                action: 'DELETE_FACE_PHOTO',
                entityType: 'Employee',
                entityId: photo.employeeId,
                details: 'Foto wajah HRD dihapus',
                changes: { faceReferenceId: photoId },
            });
        });
    } catch (error) {
        logger.error('Face photo delete failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
        throw new BusinessRuleError(DELETE_FAILED_MESSAGE);
    }
    invalidateCachedGallery(ctx.tenantKey);
}

/** Karyawan aktif beserta status data wajahnya; embedding tidak ikut dibaca. */
export async function listFaceEnrollment(
    db: PrismaClient,
): Promise<FaceEnrollmentEmployee[]> {
    const employees = await db.employee.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { name: 'asc' },
        select: {
            id: true,
            name: true,
            code: true,
            faceEmbeddings: {
                where: { modelVersion: FACE_MODEL_VERSION },
                orderBy: { createdAt: 'asc' },
                select: {
                    id: true,
                    source: true,
                    sourcePhotoUrl: true,
                    createdAt: true,
                },
            },
        },
    });
    return employees.map(({ faceEmbeddings, ...employee }) => {
        const hrdPhotos = faceEmbeddings
            .filter((row) => row.source === 'HRD_UPLOAD')
            .map((row) => ({
                id: row.id,
                url: row.sourcePhotoUrl,
                createdAt: row.createdAt,
            }));
        return {
            ...employee,
            selfieReferenceCount: faceEmbeddings.length - hrdPhotos.length,
            hrdPhotos,
        };
    });
}
