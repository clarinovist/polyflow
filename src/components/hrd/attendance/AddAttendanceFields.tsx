'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { REASON_MAX_LENGTH } from '@/services/hrd/attendance-entry-rules';
import { todayWibDateString } from '@/services/hrd/shift-window';
import { AddAttendanceEmployeeField } from './AddAttendanceEmployeeField';
import { AddAttendanceShiftFields } from './AddAttendanceShiftFields';
import { shiftFields, type AddAttendanceForm } from './add-attendance-form';
import type { WorkShift } from './attendance-recap-types';
import type { EntryOptionsState } from './useEntryOptions';

interface Props {
    form: AddAttendanceForm;
    shifts: WorkShift[];
    options: EntryOptionsState;
    disabled: boolean;
    onRetryOptions: () => void;
    onChange: (changes: Partial<AddAttendanceForm>) => void;
}

interface TextFieldProps {
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
}

function DateField({ value, disabled, onChange }: TextFieldProps) {
    return (
        <div className="space-y-1">
            <Label htmlFor="add-attendance-date">Tanggal</Label>
            <Input
                id="add-attendance-date"
                type="date"
                max={todayWibDateString()}
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

function ReasonField({ value, disabled, onChange }: TextFieldProps) {
    return (
        <div className="space-y-1">
            <Label htmlFor="add-attendance-reason">Alasan</Label>
            <Textarea
                id="add-attendance-reason"
                value={value}
                maxLength={REASON_MAX_LENGTH}
                placeholder="Contoh: lupa absen, HP mati"
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

/** Seluruh isian dialog Tambah Kehadiran. */
export function AddAttendanceFields({
    form,
    shifts,
    options,
    disabled,
    onRetryOptions,
    onChange,
}: Props) {
    return (
        <>
            <DateField
                value={form.workDate}
                disabled={disabled}
                onChange={(workDate) => onChange({ workDate })}
            />
            <AddAttendanceEmployeeField
                options={options}
                selected={form.employee}
                disabled={disabled}
                onRetry={onRetryOptions}
                onSelect={(employee) =>
                    onChange({
                        employee,
                        ...(employee &&
                            shiftFields(shifts, employee.assignedShiftId)),
                    })
                }
            />
            <AddAttendanceShiftFields
                form={form}
                shifts={shifts}
                disabled={disabled}
                onChange={onChange}
            />
            <ReasonField
                value={form.reason}
                disabled={disabled}
                onChange={(reason) => onChange({ reason })}
            />
        </>
    );
}
