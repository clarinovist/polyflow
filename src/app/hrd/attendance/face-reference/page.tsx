import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { hasAnyRole } from '@/lib/auth/roles';
import { PageHeader } from '@/components/ui/page-header';
import { FaceReferenceBackfill } from '@/components/hrd/FaceReferenceBackfill';

/**
 * Halaman tersendiri (bukan tab pengaturan yang khusus ADMIN) supaya HRD bisa
 * membukanya. CSP di sini memberi 'wasm-unsafe-eval' (lihat csp.ts); CSP dipasang
 * pada respons dokumen, jadi halaman ini harus dibuka dengan muat ulang penuh
 * (tautan <a>), bukan navigasi lunak.
 */
export default async function FaceReferencePage() {
    const session = await auth();
    if (!hasAnyRole(session?.user, ['ADMIN', 'HRD'])) {
        redirect('/hrd/attendance');
    }
    return (
        <div className="space-y-6">
            <PageHeader
                title="Data Wajah Karyawan"
                description="Bangun data wajah awal dari selfie absen yang sudah ada"
            />
            <FaceReferenceBackfill />
        </div>
    );
}
