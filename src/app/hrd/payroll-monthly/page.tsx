import Link from 'next/link';
import { PayrollMonthlyManager } from '@/components/hrd/PayrollMonthlyManager';
import { ProrateNewEmployeeCard } from '@/components/hrd/ProrateNewEmployeeCard';
import { PageHeader } from '@/components/ui/page-header';

export default function PayrollMonthlyPage() {
    return (
        <div className="space-y-6">
            <PageHeader
                title="Gaji Bulanan"
                description="Slip gaji karyawan kantor (gaji bulanan), termasuk BPJS, kasbon, dan THR."
                actions={
                    <Link
                        href="/hrd/payroll"
                        className="text-sm font-medium text-primary hover:underline"
                    >
                        Karyawan harian/borongan → Gaji Mingguan
                    </Link>
                }
            />
            <ProrateNewEmployeeCard />
            <PayrollMonthlyManager />
        </div>
    );
}
