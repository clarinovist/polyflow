'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
    activeShifts,
    describeDuration,
    shiftFields,
    type AddAttendanceForm,
} from './add-attendance-form';
import type { WorkShift } from './attendance-recap-types';

interface Props {
    form: AddAttendanceForm;
    shifts: WorkShift[];
    disabled: boolean;
    onChange: (changes: Partial<AddAttendanceForm>) => void;
}

interface TimeProps {
    id: string;
    label: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
}

function TimeField({ id, label, value, disabled, onChange }: TimeProps) {
    return (
        <div className="space-y-1">
            <Label htmlFor={id}>{label}</Label>
            <Input
                id={id}
                type="time"
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

/** Shift, jam masuk/pulang, dan ringkasan lamanya. */
export function AddAttendanceShiftFields({
    form,
    shifts,
    disabled,
    onChange,
}: Props) {
    const summary = describeDuration(form, shifts);
    return (
        <div className="space-y-2">
            <div className="space-y-1">
                <Label htmlFor="add-attendance-shift">Shift</Label>
                <NativeSelect
                    id="add-attendance-shift"
                    value={form.shiftId}
                    disabled={disabled}
                    onChange={(e) =>
                        onChange(shiftFields(shifts, e.target.value))
                    }
                >
                    <option value="">Pilih shift…</option>
                    {activeShifts(shifts).map((s) => (
                        <option key={s.id} value={s.id}>
                            {s.name}
                        </option>
                    ))}
                </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <TimeField
                    id="add-attendance-clock-in"
                    label="Jam masuk"
                    value={form.clockIn}
                    disabled={disabled}
                    onChange={(clockIn) => onChange({ clockIn })}
                />
                <TimeField
                    id="add-attendance-clock-out"
                    label="Jam pulang"
                    value={form.clockOut}
                    disabled={disabled}
                    onChange={(clockOut) => onChange({ clockOut })}
                />
            </div>
            {summary && (
                <p className="text-xs text-muted-foreground">{summary}</p>
            )}
        </div>
    );
}
