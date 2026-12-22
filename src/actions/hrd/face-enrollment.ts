'use server';

import { withTenant } from '@/lib/core/tenant';
import { requireHrdApprover } from '@/lib/auth/hrd-access';
import { safeAction, ValidationError } from '@/lib/errors/errors';
import { captureFaceJobContext } from '@/services/hrd/server-face-jobs';
import { defaultFaceEnrollmentDeps } from '@/services/hrd/face-enrollment-deps';
import {
    deleteHrdFacePhoto,
    listFaceEnrollment,
} from '@/services/hrd/face-enrollment-service';

const PHOTO_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Karyawan aktif dan status data wajahnya (ADMIN/HRD, tanpa embedding). */
export const listFaceEnrollmentAction = withTenant(
    async function listFaceEnrollmentAction() {
        return safeAction(async () => {
            await requireHrdApprover();
            const { db } = await captureFaceJobContext();
            return listFaceEnrollment(db);
        });
    },
);

/** Hapus satu foto wajah unggahan HRD (selfie absen tidak bisa dihapus). */
export const deleteHrdFacePhotoAction = withTenant(
    async function deleteHrdFacePhotoAction(photoId: unknown) {
        return safeAction(async () => {
            const session = await requireHrdApprover();
            if (
                typeof photoId !== 'string' ||
                !PHOTO_ID_PATTERN.test(photoId)
            ) {
                throw new ValidationError('Foto tidak valid');
            }
            const context = await captureFaceJobContext();
            await deleteHrdFacePhoto(defaultFaceEnrollmentDeps, context, {
                photoId,
                userId: session.user.id,
            });
            return { deleted: true };
        });
    },
);
