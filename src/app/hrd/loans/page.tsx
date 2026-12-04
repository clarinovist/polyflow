import { LoansManager } from '@/components/hrd/LoansManager';
import { PageHeader } from '@/components/ui/page-header';

export default function LoansPage() {
    return (
        <div className="space-y-6">
            <PageHeader
                title="Kasbon"
                description="Kasbon karyawan dengan cicilan atau lunas bulan depan (satu kasbon aktif per karyawan)"
            />
            <LoansManager />
        </div>
    );
}
