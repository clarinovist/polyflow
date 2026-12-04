import {
    EmployeesPageContent,
    type EmployeesPageParams,
} from '@/components/hrd/employees/EmployeesPageContent';

export default async function EmployeesPage({
    searchParams,
}: {
    searchParams: Promise<EmployeesPageParams>;
}) {
    return (
        <EmployeesPageContent
            title="Karyawan"
            params={await searchParams}
            canManage
            retryHref="/dashboard/employees"
        />
    );
}
