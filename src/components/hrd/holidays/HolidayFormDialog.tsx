'use client';

import { Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { holidayDateRange } from '@/services/hrd/company-holiday-rules';
import type { CompanyHolidayView } from '@/services/hrd/company-holiday-service';
import { EmployeePicker } from './EmployeePicker';
import { HolidayFields } from './HolidayFields';
import {
    PAST_DATE_NOTE,
    isPastDate,
    pickerOptions,
    type PickerEmployee,
} from './holiday-labels';
import { useHolidayForm } from './useHolidayForm';

interface Props {
    /** null = mencatat libur baru. */
    holiday: CompanyHolidayView | null;
    employees: ReadonlyArray<PickerEmployee>;
    today: string;
    onClose: () => void;
    onSaved: () => void;
}

function FormProblems({ problems }: { problems: string[] }) {
    if (problems.length === 0) return null;
    return (
        <Alert variant="destructive">
            <AlertDescription>
                {problems.map((problem) => (
                    <p key={problem}>{problem}</p>
                ))}
            </AlertDescription>
        </Alert>
    );
}

function FormActions({
    pending,
    onClose,
    onSubmit,
}: {
    pending: boolean;
    onClose: () => void;
    onSubmit: () => void;
}) {
    return (
        <DialogFooter>
            <Button variant="outline" onClick={onClose}>
                Batal
            </Button>
            <Button onClick={onSubmit} disabled={pending}>
                {pending && (
                    <Loader2
                        className="h-4 w-4 mr-2 animate-spin"
                        aria-hidden="true"
                    />
                )}
                Simpan
            </Button>
        </DialogFooter>
    );
}

export function HolidayFormDialog({
    holiday,
    employees,
    today,
    onClose,
    onSaved,
}: Props) {
    const form = useHolidayForm(holiday, today, onSaved);
    const isPast =
        isPastDate(form.values.date, today) || isPastDate(holiday?.date, today);

    return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {holiday ? 'Ubah libur' : 'Catat libur'}
                    </DialogTitle>
                    <DialogDescription>
                        Pilih tanggal dan karyawan yang diliburkan.
                    </DialogDescription>
                </DialogHeader>
                <HolidayFields
                    values={form.values}
                    dateRange={holidayDateRange(today)}
                    onChange={form.change}
                />
                {isPast && (
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                        {PAST_DATE_NOTE}
                    </p>
                )}
                <EmployeePicker
                    employees={pickerOptions(employees, holiday?.employees)}
                    selected={form.values.employeeIds}
                    onChange={(employeeIds) => form.change({ employeeIds })}
                />
                <FormProblems problems={form.problems} />
                <FormActions
                    pending={form.pending}
                    onClose={onClose}
                    onSubmit={form.submit}
                />
            </DialogContent>
        </Dialog>
    );
}
