import { MobileReadError } from '@/components/mobile/MobileReadError';
import { PageHeader } from '@/components/ui/page-header';
import { getWorkShifts } from '@/actions/admin/work-shifts';
import { ShiftList } from '@/components/production/ShiftList';
import { ShiftPageHeader } from '@/components/production/ShiftPageHeader';

/**
 * Jam shift kerja untuk HRD. Data sama dengan Produksi → Pengaturan Shift;
 * shift tiap karyawan dipilih di profil karyawan (tab Shift).
 */
export default async function HrdShiftsPage() {
    const result = await getWorkShifts();
    if (!result.success || !result.data) {
        return <MobileReadError title="Jam shift gagal dimuat" />;
    }

    return (
        <div className="min-w-0 space-y-6">
            <PageHeader
                title="Jam Shift"
                description="Atur jam masuk dan pulang tiap shift, misalnya Kantor 08:00–16:00 dan Produksi 07:00–15:00. Shift tiap karyawan dipilih di profil karyawan, tab Shift. Karyawan tanpa shift memakai shift aktif yang paling pagi."
                actions={<ShiftPageHeader />}
            />
            <ShiftList shifts={result.data} />
        </div>
    );
}
