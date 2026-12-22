'use client';

import { useId } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { CompanyHolidayView } from '@/services/hrd/company-holiday-service';
import { formatHolidayDate, holidayPayLabel } from './holiday-labels';

interface ItemProps {
    holiday: CompanyHolidayView;
    canEdit: boolean;
    onEdit: (holiday: CompanyHolidayView) => void;
    onDelete: (holiday: CompanyHolidayView) => void;
}

function HolidayNames({
    employees,
}: {
    employees: CompanyHolidayView['employees'];
}) {
    return (
        <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">
                {`${employees.length} karyawan — lihat nama`}
            </summary>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {employees.map((employee) => (
                    <li key={employee.id}>
                        <span>{employee.name}</span>{' '}
                        <span className="text-xs text-muted-foreground">
                            {employee.code}
                            {employee.isActive ? '' : ' · nonaktif'}
                        </span>
                    </li>
                ))}
            </ul>
        </details>
    );
}

function HolidayItem({ holiday, canEdit, onEdit, onDelete }: ItemProps) {
    const titleId = useId();
    return (
        <li aria-labelledby={titleId} className="rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">
                        {formatHolidayDate(holiday.date)}
                    </p>
                    <h2 id={titleId} className="font-medium">
                        {holiday.name}
                    </h2>
                    <Badge variant={holiday.isPaid ? 'default' : 'secondary'}>
                        {holidayPayLabel(holiday.isPaid)}
                    </Badge>
                </div>
                {canEdit && (
                    <div className="flex gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            aria-label={`Ubah ${holiday.name}`}
                            onClick={() => onEdit(holiday)}
                        >
                            Ubah
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Hapus ${holiday.name}`}
                            onClick={() => onDelete(holiday)}
                        >
                            Hapus
                        </Button>
                    </div>
                )}
            </div>
            <HolidayNames employees={holiday.employees} />
        </li>
    );
}

export function HolidayList({
    holidays,
    ...itemProps
}: { holidays: ReadonlyArray<CompanyHolidayView> } & Omit<
    ItemProps,
    'holiday'
>) {
    if (holidays.length === 0) {
        return (
            <p className="py-10 text-center text-sm text-muted-foreground">
                Belum ada libur yang dicatat.
            </p>
        );
    }
    return (
        <ul className="space-y-3">
            {holidays.map((holiday) => (
                <HolidayItem
                    key={holiday.id}
                    holiday={holiday}
                    {...itemProps}
                />
            ))}
        </ul>
    );
}
