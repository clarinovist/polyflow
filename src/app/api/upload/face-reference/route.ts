import { NextRequest, NextResponse } from 'next/server';
import { unstable_rethrow } from 'next/navigation';
import { auth } from '@/auth';
import { requireApiAuth } from '@/lib/tools/api-auth';
import { getTenantIdFromContext } from '@/lib/core/prisma';
import { requireModuleFromRequest } from '@/lib/modules/guard';
import { withTenantRoute } from '@/lib/core/tenant';
import { logger } from '@/lib/config/logger';
import { ApplicationError } from '@/lib/errors/errors';
import { HRD_DOC_APPROVER_ROLES } from '@/lib/hrd/hrd-doc-access';
import { FACE_HRD_PHOTO_MAX_BYTES } from '@/lib/face/constants';
import { detectImageType } from '@/lib/media/image-signature';
import { captureFaceJobContext } from '@/services/hrd/server-face-jobs';
import { describeFaceError } from '@/services/hrd/server-face-reference-service';
import { enrollFacePhoto } from '@/services/hrd/face-enrollment-service';
import { defaultFaceEnrollmentDeps } from '@/services/hrd/face-enrollment-deps';

const MODULE = 'FaceReferenceUpload';
const EMPLOYEE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const FAILED_MESSAGE = 'Gagal menyimpan foto wajah. Coba lagi.';

const fail = (error: string, status: number) =>
    NextResponse.json({ success: false, error }, { status });

function denyAccess(status: number) {
    return status === 401
        ? fail('Sesi berakhir, silakan masuk lagi.', 401)
        : fail('Hanya admin atau HRD yang dapat mengunggah foto wajah.', 403);
}

/** Berkas dan isian form yang sudah divalidasi, atau respons penolakan. */
async function readUpload(request: NextRequest) {
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    const employeeId = form?.get('employeeId');
    if (!(file instanceof File) || typeof employeeId !== 'string') {
        return { denied: fail('Foto dan karyawan wajib diisi.', 400) };
    }
    if (!EMPLOYEE_ID_PATTERN.test(employeeId)) {
        return { denied: fail('Karyawan tidak valid.', 400) };
    }
    if (file.size === 0 || file.size > FACE_HRD_PHOTO_MAX_BYTES) {
        return { denied: fail('Ukuran foto harus di bawah 4 MB.', 400) };
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const contentType = detectImageType(bytes);
    if (contentType === 'image/heic') {
        return {
            denied: fail('Foto HEIC belum didukung, pakai JPG/PNG.', 400),
        };
    }
    if (!contentType) {
        return {
            denied: fail(
                'Format foto tidak didukung, pakai JPG/PNG/WebP.',
                400,
            ),
        };
    }
    const confirm = form?.get('confirm') === 'true';
    return { upload: { employeeId, bytes, contentType, confirm } };
}

/**
 * Sesi milik suatu tenant pada host tanpa tenant akan menulis ke DB utama
 * (requireApiAuth hanya mencocokkan sesi bila tenant ada), jadi ditolak.
 */
async function isOutsideSessionTenant(): Promise<boolean> {
    if (getTenantIdFromContext()) return false;
    const user = (await auth())?.user;
    return Boolean(user?.tenantId || user?.globalAccountId);
}

/** Jalan di dalam konteks tenant (withTenantRoute): db, cache, dan prefix R2. */
async function enroll(request: NextRequest, userId: string) {
    if (await isOutsideSessionTenant()) return denyAccess(403);
    const { upload, denied } = await readUpload(request);
    if (denied) return denied;
    const context = await captureFaceJobContext();
    const data = await enrollFacePhoto(defaultFaceEnrollmentDeps, context, {
        ...upload,
        userId,
    });
    return NextResponse.json({ success: true, data });
}

export async function POST(request: NextRequest): Promise<Response> {
    try {
        // Menolak tenant tak dikenal tanpa fallback ke DB utama.
        const auth = await requireApiAuth(request, [...HRD_DOC_APPROVER_ROLES]);
        if (auth.response) return denyAccess(auth.response.status);

        const moduleDeny = await requireModuleFromRequest(request, 'HRD');
        if (moduleDeny) {
            return fail('Modul HRD tidak aktif untuk perusahaan ini.', 403);
        }

        const handle = withTenantRoute((req) => enroll(req, auth.userId));
        return (await handle(request)) ?? fail(FAILED_MESSAGE, 500);
    } catch (error) {
        // Redirect ke /login bukan kegagalan, lempar ulang.
        unstable_rethrow(error);
        if (error instanceof ApplicationError) {
            return fail(error.message, error.statusCode);
        }
        logger.error('Face reference upload failed', {
            module: MODULE,
            ...describeFaceError(error),
        });
        return fail(FAILED_MESSAGE, 500);
    }
}
