'use server';

import { prisma } from '@/lib/core/prisma';
import { withTenant } from '@/lib/core/tenant';
import { requireHrdApprover } from '@/lib/auth/hrd-access';
import { safeAction } from '@/lib/errors/errors';
import {
    listFaceBackfillCandidates,
    saveFaceBackfillBatch,
} from '@/services/hrd/face-reference-backfill-service';

/**
 * Bangun referensi wajah dari selfie absen lama (dijalankan manual oleh HRD).
 * Hanya ADMIN atau HRD. Embedding dihitung di browser; server memverifikasi
 * ulang pasangan foto-karyawan dan menyaring konsistensi.
 */
export const listFaceBackfillCandidatesAction = withTenant(
    async function listFaceBackfillCandidatesAction() {
        return safeAction(async () => {
            await requireHrdApprover();
            return listFaceBackfillCandidates(prisma);
        });
    },
);

export const saveFaceBackfillBatchAction = withTenant(
    async function saveFaceBackfillBatchAction(items: unknown) {
        return safeAction(async () => {
            await requireHrdApprover();
            return saveFaceBackfillBatch(prisma, items);
        });
    },
);
