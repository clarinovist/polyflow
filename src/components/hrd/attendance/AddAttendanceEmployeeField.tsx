'use client';

import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import type { AttendanceEntryOption } from '@/services/hrd/attendance-entry-service';
import { EmployeeNameSearch } from '../EmployeeNameSearch';
import type { EntryOptionsState } from './useEntryOptions';

interface Props {
    options: EntryOptionsState;
    selected: AttendanceEntryOption | null;
    disabled: boolean;
    onSelect: (employee: AttendanceEntryOption | null) => void;
    onRetry: () => void;
}

function toSearchOption(employee: AttendanceEntryOption) {
    return {
        id: employee.employeeId,
        name: employee.name,
        code: employee.code,
    };
}

function OptionsNotice({
    options,
    selected,
    onRetry,
}: Pick<Props, 'options' | 'selected' | 'onRetry'>) {
    if (options.status === 'loading') {
        return (
            <p role="status" className="text-xs text-muted-foreground">
                Memuat daftar karyawan…
            </p>
        );
    }
    if (options.status === 'error') {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm text-destructive">
                    {options.message}
                </p>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onRetry}
                >
                    Coba lagi
                </Button>
            </div>
        );
    }
    const isMissing =
        options.status === 'ready' &&
        selected !== null &&
        !options.employees.some((e) => e.employeeId === selected.employeeId);
    return isMissing ? (
        <p className="text-sm text-destructive">
            Karyawan ini belum bergabung atau tidak aktif pada tanggal tersebut.
        </p>
    ) : null;
}

/** Pemilih karyawan (cari nama/kode) beserta status pemuatan daftarnya. */
export function AddAttendanceEmployeeField({
    options,
    selected,
    disabled,
    onSelect,
    onRetry,
}: Props) {
    const employees = useMemo(
        () => (options.status === 'ready' ? options.employees : []),
        [options],
    );
    const searchOptions = useMemo(
        () => employees.map(toSearchOption),
        [employees],
    );

    return (
        <div className="space-y-1">
            <EmployeeNameSearch
                employees={searchOptions}
                selected={selected && toSearchOption(selected)}
                disabled={disabled || (!selected && options.status !== 'ready')}
                onSelect={(choice) =>
                    onSelect(
                        employees.find((e) => e.employeeId === choice?.id) ??
                            null,
                    )
                }
            />
            <OptionsNotice
                options={options}
                selected={selected}
                onRetry={onRetry}
            />
        </div>
    );
}
