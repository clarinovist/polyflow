'use client';

import { useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { StatusFilterChips } from '@/components/ui/status-filter-chips';
import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';
import {
    buildFilterOptions,
    filterEmployees,
    getEnrollmentStatus,
    type EnrollmentFilter,
} from './faceEnrollmentView';
import { FaceEmployeeRow } from './FaceEmployeeRow';

type Props = Omit<ComponentProps<typeof FaceEmployeeRow>, 'employee'> & {
    employees: FaceEnrollmentEmployee[];
};

interface ControlsProps {
    employees: FaceEnrollmentEmployee[];
    query: string;
    filter: EnrollmentFilter;
    onQueryChange: (query: string) => void;
    onFilterChange: (filter: EnrollmentFilter) => void;
}

function DirectoryControls({
    employees,
    query,
    filter,
    onQueryChange,
    onFilterChange,
}: ControlsProps) {
    return (
        <>
            <Input
                type="search"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="Cari nama atau kode"
                aria-label="Cari nama atau kode karyawan"
                className="sm:max-w-xs"
            />
            <StatusFilterChips
                label="Filter data wajah"
                options={buildFilterOptions(employees)}
                value={filter}
                onChange={onFilterChange}
            />
        </>
    );
}

/** Ringkasan, pencarian, filter, dan daftar karyawan aktif. */
export function FaceEmployeeDirectory({ employees, ...rowProps }: Props) {
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<EnrollmentFilter>('all');
    if (employees.length === 0) {
        return (
            <p className="text-sm text-muted-foreground">
                Belum ada karyawan aktif.
            </p>
        );
    }
    const visible = filterEmployees(employees, filter, query);
    const missing = employees.filter(
        (employee) => getEnrollmentStatus(employee) === 'none',
    ).length;

    return (
        <div className="space-y-3">
            <p className="text-sm font-medium">
                {missing} dari {employees.length} karyawan aktif belum punya
                data wajah.
            </p>
            <DirectoryControls
                employees={employees}
                query={query}
                filter={filter}
                onQueryChange={setQuery}
                onFilterChange={setFilter}
            />
            {visible.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    Tidak ada karyawan yang cocok dengan pencarian atau filter.
                </p>
            ) : (
                <ul className="divide-y divide-border">
                    {visible.map((employee) => (
                        <FaceEmployeeRow
                            key={employee.id}
                            employee={employee}
                            {...rowProps}
                        />
                    ))}
                </ul>
            )}
        </div>
    );
}
