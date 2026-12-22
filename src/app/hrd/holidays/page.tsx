import { Suspense } from 'react';
import { getCompanyHolidayOverview } from '@/actions/hrd/company-holidays';
import { CompanyHolidaysManager } from '@/components/hrd/holidays/CompanyHolidaysManager';
import { HolidaysSkeleton } from '@/components/hrd/holidays/HolidaysSkeleton';
import { PageHeader } from '@/components/ui/page-header';

export const dynamic = 'force-dynamic';

async function HolidaysContent() {
    const res = await getCompanyHolidayOverview();
    if (!res.success) {
        return (
            <p role="alert" className="text-sm text-destructive">
                Gagal memuat data libur. Muat ulang halaman.
            </p>
        );
    }
    return <CompanyHolidaysManager {...res.data} />;
}

export default function CompanyHolidaysPage() {
    return (
        <div className="space-y-6">
            <PageHeader
                title="Libur Perusahaan"
                description="Tanggal libur dan karyawan yang diliburkan."
            />
            <Suspense fallback={<HolidaysSkeleton />}>
                <HolidaysContent />
            </Suspense>
        </div>
    );
}
