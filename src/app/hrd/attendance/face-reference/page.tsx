import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { hasAnyRole } from '@/lib/auth/roles';
import { PageHeader } from '@/components/ui/page-header';
import { FaceReferenceBackfill } from '@/components/hrd/FaceReferenceBackfill';
import { FaceEnrollmentSection } from '@/components/hrd/face-enrollment/FaceEnrollmentSection';
import { listFaceEnrollmentAction } from '@/actions/hrd/face-enrollment';

/**
 * Halaman tersendiri (bukan tab pengaturan yang khusus ADMIN) supaya HRD bisa
 * membukanya. Embedding wajah dihitung di server (tanpa model di browser),
 * jadi halaman ini tidak lagi butuh 'wasm-unsafe-eval' (lihat csp.ts) dan
 * boleh dibuka lewat navigasi lunak.
 */
export default async function FaceReferencePage() {
    const session = await auth();
    if (!hasAnyRole(session?.user, ['ADMIN', 'HRD'])) {
        redirect('/hrd/attendance');
    }
    const list = await listFaceEnrollmentAction();
    return (
        <div className="space-y-6">
            <PageHeader
                title="Data Wajah Karyawan"
                description="Daftarkan foto wajah karyawan dari HRD, atau bangun data awal dari selfie absen"
            />
            <FaceEnrollmentSection
                initialEmployees={list.success ? list.data : null}
                initialError={list.success ? null : list.error}
            />
            <FaceReferenceBackfill />
        </div>
    );
}
