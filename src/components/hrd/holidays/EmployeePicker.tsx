'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    addIds,
    filterEmployees,
    removeIds,
    type PickerEmployee,
} from './holiday-labels';

interface Props {
    employees: ReadonlyArray<PickerEmployee>;
    selected: ReadonlyArray<string>;
    onChange: (selected: string[]) => void;
}

function EmployeeOption({
    employee,
    isChecked,
    onToggle,
}: {
    employee: PickerEmployee;
    isChecked: boolean;
    onToggle: (isChecked: boolean) => void;
}) {
    const id = useId();
    return (
        <li className="flex items-center gap-2 px-3 py-2">
            <Checkbox
                id={id}
                checked={isChecked}
                onCheckedChange={(next) => onToggle(next === true)}
            />
            <label htmlFor={id} className="flex-1 cursor-pointer text-sm">
                {employee.name}{' '}
                <span className="text-xs text-muted-foreground">
                    {employee.code}
                    {employee.isActive === false ? ' · nonaktif' : ''}
                </span>
            </label>
        </li>
    );
}

/** "Pilih semua"/"Kosongkan" hanya menyentuh hasil pencarian yang tampil. */
function PickerToolbar({
    visibleIds,
    selected,
    onChange,
}: Pick<Props, 'selected' | 'onChange'> & { visibleIds: string[] }) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange(addIds(selected, visibleIds))}
            >
                Pilih semua
            </Button>
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange(removeIds(selected, visibleIds))}
            >
                Kosongkan
            </Button>
            <span
                className="ml-auto text-sm text-muted-foreground"
                aria-live="polite"
            >
                {`${selected.length} karyawan dipilih`}
            </span>
        </div>
    );
}

function PickerList({
    visible,
    selected,
    onChange,
}: Pick<Props, 'selected' | 'onChange'> & { visible: PickerEmployee[] }) {
    const selectedSet = new Set(selected);
    const toggle = (id: string, isChecked: boolean) =>
        onChange(
            isChecked ? addIds(selected, [id]) : removeIds(selected, [id]),
        );

    if (visible.length === 0) {
        return (
            <p className="rounded-md border px-3 py-4 text-sm text-muted-foreground">
                Tidak ada karyawan yang cocok.
            </p>
        );
    }
    return (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-md border">
            {visible.map((employee) => (
                <EmployeeOption
                    key={employee.id}
                    employee={employee}
                    isChecked={selectedSet.has(employee.id)}
                    onToggle={(isChecked) => toggle(employee.id, isChecked)}
                />
            ))}
        </ul>
    );
}

export function EmployeePicker({ employees, selected, onChange }: Props) {
    const [query, setQuery] = useState('');
    const visible = filterEmployees(employees, query);

    return (
        <div className="grid gap-2">
            <Label htmlFor="holiday-employee-search">Cari karyawan</Label>
            <Input
                id="holiday-employee-search"
                value={query}
                placeholder="Nama atau kode"
                onChange={(e) => setQuery(e.target.value)}
            />
            <PickerToolbar
                visibleIds={visible.map((employee) => employee.id)}
                selected={selected}
                onChange={onChange}
            />
            <PickerList
                visible={visible}
                selected={selected}
                onChange={onChange}
            />
        </div>
    );
}
