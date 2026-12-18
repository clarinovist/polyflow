'use client';

import { memo } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { ShiftRosterEmployee } from '@/services/hrd/shift-roster-service';
import { describeShiftSource } from './shift-roster-format';

interface RosterRowProps {
    employee: ShiftRosterEmployee;
    isSelected: boolean;
    disabled: boolean;
    showCurrentShift: boolean;
    onToggle: (employeeId: string) => void;
}

/** Dimemo: mencentang satu karyawan tidak merender ulang ratusan baris lain. */
const RosterRow = memo(function RosterRow({
    employee,
    isSelected,
    disabled,
    showCurrentShift,
    onToggle,
}: RosterRowProps) {
    const inputId = `roster-pick-${employee.id}`;
    return (
        <li className="flex items-start gap-2 border-t px-3 py-2 text-sm">
            <Checkbox
                id={inputId}
                aria-label={`Pilih ${employee.name}`}
                className="mt-0.5"
                checked={isSelected}
                disabled={disabled}
                onCheckedChange={() => onToggle(employee.id)}
            />
            <label htmlFor={inputId} className="min-w-0 flex-1">
                <span className="block truncate">
                    <span className="font-mono text-xs text-muted-foreground">
                        {employee.code}
                    </span>{' '}
                    — {employee.name}
                </span>
                {showCurrentShift && employee.currentShiftName && (
                    <span className="block text-xs text-muted-foreground">
                        {`Shift sekarang: ${employee.currentShiftName} (${describeShiftSource(employee.currentShiftPeriod)})`}
                    </span>
                )}
                {employee.hasOtherPeriodSchedule && (
                    <span className="block text-xs text-amber-700">
                        Ada jadwal periode lain
                    </span>
                )}
                {employee.hasInactiveShift && (
                    <span className="block text-xs text-amber-700">
                        Jadwalnya memakai shift nonaktif
                    </span>
                )}
            </label>
        </li>
    );
});

interface ShiftRosterColumnProps {
    title: string;
    subtitle?: string;
    /** Jumlah seluruh karyawan di kolom, termasuk yang tersaring pencarian. */
    totalCount: number;
    visibleEmployees: readonly ShiftRosterEmployee[];
    selected: ReadonlySet<string>;
    disabled: boolean;
    showCurrentShift: boolean;
    onToggle: (employeeId: string) => void;
    onToggleAllVisible: (employeeIds: readonly string[]) => void;
}

export function ShiftRosterColumn({
    title,
    subtitle,
    totalCount,
    visibleEmployees,
    selected,
    disabled,
    showCurrentShift,
    onToggle,
    onToggleAllVisible,
}: ShiftRosterColumnProps) {
    return (
        <section
            role="group"
            aria-label={title}
            className="min-w-0 rounded-xl border"
        >
            <header className="space-y-1 bg-muted/40 p-3">
                <h3 className="text-sm font-semibold">{title}</h3>
                <p className="text-xs text-muted-foreground">
                    {subtitle ? `${subtitle} · ` : ''}
                    {totalCount} karyawan
                </p>
                <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Centang semua yang tampil di ${title}`}
                    disabled={disabled || visibleEmployees.length === 0}
                    onClick={() =>
                        onToggleAllVisible(visibleEmployees.map((e) => e.id))
                    }
                >
                    Centang semua yang tampil
                </Button>
            </header>
            <ul className="max-h-96 overflow-y-auto">
                {visibleEmployees.length === 0 && (
                    <li className="border-t p-4 text-center text-sm text-muted-foreground">
                        Tidak ada karyawan
                    </li>
                )}
                {visibleEmployees.map((employee) => (
                    <RosterRow
                        key={employee.id}
                        employee={employee}
                        isSelected={selected.has(employee.id)}
                        disabled={disabled}
                        showCurrentShift={showCurrentShift}
                        onToggle={onToggle}
                    />
                ))}
            </ul>
        </section>
    );
}
