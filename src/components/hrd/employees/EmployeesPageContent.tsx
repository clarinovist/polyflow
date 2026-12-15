import { getEmployees } from '@/actions/admin/employees';
import { Plus, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import Link from 'next/link';
import { EmployeesDirectory } from '@/components/hrd/EmployeesDirectory';
import type { EmployeeRecord } from '@/lib/hrd/employee-directory-helpers';

export interface EmployeesPageParams {
    status?: string;
    payType?: string;
    employment?: string;
}

interface Props {
    title: string;
    params: EmployeesPageParams;
    /** Tambah karyawan dan buka detail ada di /dashboard/employees/*. */
    canManage: boolean;
    retryHref: string;
}

/** Direktori karyawan, dipakai /dashboard/employees dan /hrd/employees. */
export async function EmployeesPageContent({
    title,
    params,
    canManage,
    retryHref,
}: Props) {
    const result = await getEmployees();

    if (!result.success) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[400px] border-2 border-dashed rounded-xl p-8 text-center bg-muted/5">
                <AlertCircle className="h-12 w-12 text-destructive mb-4 animate-pulse" />
                <h3 className="text-xl font-bold text-foreground">
                    Gagal Memuat Karyawan
                </h3>
                <p className="text-muted-foreground mt-2 max-w-sm mx-auto">
                    {result.error}
                </p>
                <Button variant="outline" className="mt-6" asChild>
                    <Link href={retryHref}>Coba Lagi</Link>
                </Button>
            </div>
        );
    }

    const rawEmployees = result.data || [];

    const employees: EmployeeRecord[] = rawEmployees.map(
        (e: Record<string, unknown>) => ({
            id: e.id as string,
            name: e.name as string,
            code: e.code as string,
            role: e.role as string,
            status: e.status as string,
            payType: e.payType as string,
            employmentStatus: e.employmentStatus as string,
            joinDate: e.joinDate as Date | string | null,
            probationEndDate: e.probationEndDate as Date | string | null,
            contractEndDate: e.contractEndDate as Date | string | null,
            dailyRate:
                typeof e.dailyRate === 'object' &&
                e.dailyRate !== null &&
                'toNumber' in (e.dailyRate as object)
                    ? (e.dailyRate as { toNumber(): number }).toNumber()
                    : Number(e.dailyRate ?? 0),
            monthlySalary:
                e.monthlySalary != null
                    ? typeof e.monthlySalary === 'object' &&
                      'toNumber' in (e.monthlySalary as object)
                        ? (e.monthlySalary as { toNumber(): number }).toNumber()
                        : Number(e.monthlySalary)
                    : null,
        }),
    );

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                title={title}
                description="Master data operator produksi & staf kantor"
                actions={
                    canManage ? (
                        <Button asChild>
                            <Link href="/dashboard/employees/create">
                                <Plus className="h-4 w-4 mr-2" />
                                Tambah Karyawan
                            </Link>
                        </Button>
                    ) : undefined
                }
            />

            <EmployeesDirectory
                employees={employees}
                initialStatus={params.status}
                initialPayType={params.payType}
                initialEmployment={params.employment}
                canOpenDetail={canManage}
            />
        </div>
    );
}
