import { BpjsRecap } from '@/components/hrd/BpjsRecap';
import { PageHeader } from '@/components/ui/page-header';

export default function HrdBpjsPage() {
    return (
        <div className="space-y-6">
            <PageHeader
                title="BPJS"
                description="Peserta dan iuran BPJS per bulan, beserta potongan yang benar-benar terpotong dari gaji"
            />
            <BpjsRecap />
        </div>
    );
}
