import { getMyPermissions } from '@/actions/admin/permissions';
import { isPathAllowedByResources } from '@/lib/auth/access-policy';
import {
    EmployeesPageContent,
    type EmployeesPageParams,
} from '@/components/hrd/employees/EmployeesPageContent';

/**
 * Direktori karyawan di dalam portal HRD (sidebar + tab tetap tampil).
 * Tambah/detail karyawan ada di /dashboard/employees/*, jadi hanya
 * ditawarkan bila pengguna punya resource itu (Finance tidak).
 */
export default async function HrdEmployeesPage({
    searchParams,
}: {
    searchParams: Promise<EmployeesPageParams>;
}) {
    const permissions = await getMyPermissions();
    const resources =
        permissions.success && permissions.data ? permissions.data : [];

    return (
        <EmployeesPageContent
            title="Data Karyawan"
            params={await searchParams}
            canManage={isPathAllowedByResources(
                '/dashboard/employees',
                resources,
            )}
            retryHref="/hrd/employees"
        />
    );
}
