'use server';

import { withTenant } from '@/lib/core/tenant';
import { requireHrdApprover } from '@/lib/auth/hrd-access';
import { safeAction } from '@/lib/errors/errors';
import { captureFaceJobContext } from '@/services/hrd/server-face-jobs';
import { defaultFaceServerDeps } from '@/services/hrd/server-face-deps';
import {
    parseBackfillCursor,
    runServerFaceBackfillChunk,
} from '@/services/hrd/server-face-reference-service';

/**
 * Bangun referensi wajah dari selfie absen lama, satu langkah (~20 foto) per
 * panggilan; halaman HRD memanggil berulang dengan kursor sampai selesai.
 * Hanya ADMIN atau HRD. Embedding dihitung di server dari selfie di R2; server
 * memverifikasi pasangan foto-karyawan dan menyaring konsistensi.
 */
export const runFaceBackfillChunkAction = withTenant(
    async function runFaceBackfillChunkAction(cursor?: unknown) {
        return safeAction(async () => {
            await requireHrdApprover();
            const parsedCursor = parseBackfillCursor(cursor);
            const context = await captureFaceJobContext();
            return runServerFaceBackfillChunk(defaultFaceServerDeps, {
                ...context,
                cursor: parsedCursor,
            });
        });
    },
);
