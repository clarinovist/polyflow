import { DisciplinaryManager } from '@/components/hrd/DisciplinaryManager';
import { PageHeader } from '@/components/ui/page-header';

export default function DisciplinaryPage() {
    return (
        <div className="space-y-6">
            <PageHeader
                title="Sanksi Disiplin"
                description="Riwayat SP, teguran, dan skorsing karyawan"
            />
            <DisciplinaryManager />
        </div>
    );
}
