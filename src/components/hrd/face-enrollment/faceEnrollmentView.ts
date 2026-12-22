import type { StatusFilterOption } from '@/components/ui/status-filter-chips';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';

export type EnrollmentFilter = 'all' | 'none' | 'selfie' | 'hrd';

const FILTER_LABELS: Record<EnrollmentFilter, string> = {
    all: 'Semua',
    none: 'Belum ada',
    selfie: 'Dari selfie',
    hrd: 'Foto HRD',
};
const FILTERS = Object.keys(FILTER_LABELS) as EnrollmentFilter[];

/** Foto HRD menang: karyawan yang punya keduanya masuk "Foto HRD". */
export function getEnrollmentStatus(
    employee: FaceEnrollmentEmployee,
): Exclude<EnrollmentFilter, 'all'> {
    if (employee.hrdPhotos.length > 0) return 'hrd';
    return employee.selfieReferenceCount > 0 ? 'selfie' : 'none';
}

export function describeStatuses(employee: FaceEnrollmentEmployee): string[] {
    const { hrdPhotos, selfieReferenceCount } = employee;
    const labels = [
        ...(hrdPhotos.length > 0
            ? [`${FILTER_LABELS.hrd} (${hrdPhotos.length})`]
            : []),
        ...(selfieReferenceCount > 0
            ? [`${FILTER_LABELS.selfie} (${selfieReferenceCount})`]
            : []),
    ];
    return labels.length > 0 ? labels : [FILTER_LABELS.none];
}

export function filterEmployees(
    employees: readonly FaceEnrollmentEmployee[],
    filter: EnrollmentFilter,
    query: string,
): FaceEnrollmentEmployee[] {
    const needle = query.trim().toLowerCase();
    return employees.filter(
        (employee) =>
            (filter === 'all' || getEnrollmentStatus(employee) === filter) &&
            `${employee.name} ${employee.code}`.toLowerCase().includes(needle),
    );
}

export function buildFilterOptions(
    employees: readonly FaceEnrollmentEmployee[],
): StatusFilterOption<EnrollmentFilter>[] {
    return FILTERS.map((value) => ({
        value,
        label: FILTER_LABELS[value],
        count: filterEmployees(employees, value, '').length,
    }));
}
